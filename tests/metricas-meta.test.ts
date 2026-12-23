import { describe, expect, it } from "vitest";
import { leerMetaCuenta } from "../metricas/meta.mjs";

/**
 * Respuestas SINTÉTICAS de la Graph API: sin red ni token real. Se comprueba
 * que el token viaja en la cabecera Bearer, nunca en la URL, y que se derivan
 * gasto/clics/mensajes/fechas y el gasto diario.
 */
function respuesta(cuerpo: unknown) {
  return {
    ok: true,
    status: 200,
    async json() {
      return cuerpo;
    },
  };
}

function respuestaVacia() {
  return respuesta({ data: [], paging: {} });
}

function respuestaError(
  codigo: number | undefined,
  opciones: {
    estado?: number;
    subcodigo?: number;
    mensaje?: string;
    isTransient?: boolean;
  } = {},
) {
  const { estado = 400, subcodigo, mensaje = `error ${codigo}`, isTransient } = opciones;
  return {
    ok: false,
    status: estado,
    async json() {
      return {
        error: {
          message: mensaje,
          ...(codigo === undefined ? {} : { code: codigo }),
          ...(subcodigo === undefined ? {} : { error_subcode: subcodigo }),
          ...(isTransient === undefined ? {} : { is_transient: isTransient }),
        },
      };
    },
  };
}

describe("metricas/meta · lectura de campañas, insights y gasto diario", () => {
  it("normaliza campañas, extrae mensajes y fija fin al último día con gasto", async () => {
    const urls: string[] = [];
    const cabeceras: Array<Record<string, string>> = [];
    const camposPedidos: string[][] = [];
    const buscar = async (url: URL, init: RequestInit) => {
      urls.push(String(url));
      cabeceras.push((init.headers ?? {}) as Record<string, string>);
      const params = url.searchParams;
      camposPedidos.push(String(params.get("fields") ?? "").split(","));
      if (url.pathname.endsWith("/campaigns")) {
        return respuesta({
          data: [
            {
              id: "c1",
              name: "CAMPAÑA ACTIVA SINTÉTICA",
              objective: "OUTCOME_LEADS",
              status: "ACTIVE",
              effective_status: "ACTIVE",
              start_time: "2026-12-01T00:00:00+0000",
            },
            {
              id: "c2",
              name: "CAMPAÑA PAUSADA SINTÉTICA",
              objective: "OUTCOME_TRAFFIC",
              status: "PAUSED",
              effective_status: "PAUSED",
              start_time: "2026-11-01T00:00:00+0000",
            },
          ],
          paging: {},
        });
      }
      if (params.get("time_increment") === "1") {
        return respuesta({
          data: [
            { campaign_id: "c1", date_start: "2026-12-10", spend: "10.5", clicks: "500", inline_link_clicks: "40", actions: [] },
            { campaign_id: "c2", date_start: "2026-11-02", spend: "2", clicks: "500", inline_link_clicks: "4", actions: [] },
            { campaign_id: "c2", date_start: "2026-11-03", spend: "3", clicks: "500", inline_link_clicks: "4", actions: [] },
            { campaign_id: "c2", date_start: "2026-11-04", spend: "0", clicks: "0", inline_link_clicks: "0", actions: [] },
          ],
          paging: {},
        });
      }
      return respuesta({
        data: [
          {
            campaign_id: "c1",
            spend: "10.5",
            clicks: "500",
            inline_link_clicks: "40",
            actions: [
              { action_type: "onsite_conversion.messaging_conversation_started_7d", value: "3" },
            ],
          },
          { campaign_id: "c2", spend: "5", clicks: "500", inline_link_clicks: "4", actions: [] },
        ],
        paging: {},
      });
    };

    const resultado = await leerMetaCuenta({
      cuenta: "act_999",
      token: "token-sintetico",
      buscar,
    });

    expect(resultado.campanas).toHaveLength(2);
    const activa = resultado.campanas.find((c: { id: string }) => c.id === "c1");
    const pausada = resultado.campanas.find((c: { id: string }) => c.id === "c2");
    expect(activa).toMatchObject({
      id: "c1",
      nombre: "CAMPAÑA ACTIVA SINTÉTICA",
      objetivo: "OUTCOME_LEADS",
      estado: "ACTIVE",
      activa: true,
      inicio: "2026-12-01",
      fin: null,
      gasto: 10.5,
      clics: 40,
      mensajes: 3,
      visitasPerfil: null,
    });
    expect(pausada).toMatchObject({
      id: "c2",
      activa: false,
      estado: "PAUSED",
      inicio: "2026-11-01",
      fin: "2026-11-03",
      gasto: 5,
      clics: 4,
      mensajes: 0,
    });
    expect(camposPedidos.length).toBeGreaterThanOrEqual(3);
    const consultasInsights = camposPedidos.filter((campos) => campos.includes("campaign_id"));
    expect(consultasInsights).toHaveLength(2);
    for (const campos of consultasInsights) {
      expect(campos).toContain("inline_link_clicks");
    }
    expect(resultado.diario["2026-12-10"]).toEqual({ c1: 10.5 });
    expect(resultado.diario["2026-11-03"]).toEqual({ c2: 3 });

    for (const url of urls) {
      expect(url).not.toContain("token-sintetico");
      expect(url).not.toContain("access_token");
    }
    for (const headers of cabeceras) {
      expect(headers.authorization).toBe("Bearer token-sintetico");
    }
  });
});

describe("metricas/meta · Clics = inline_link_clicks", () => {
  it("reporta el valor de inline_link_clicks aunque clicks sea mayor", async () => {
    const buscar = async (url: URL) => {
      if (url.pathname.endsWith("/campaigns")) {
        return respuesta({
          data: [
            {
              id: "c1",
              name: "CAMPAÑA SINTÉTICA",
              objective: "OUTCOME_LEADS",
              status: "ACTIVE",
              effective_status: "ACTIVE",
              start_time: "2026-12-01T00:00:00+0000",
            },
          ],
          paging: {},
        });
      }
      if (url.searchParams.get("time_increment") === "1") {
        return respuesta({ data: [], paging: {} });
      }
      return respuesta({
        data: [
          {
            campaign_id: "c1",
            spend: "10",
            clicks: "500",
            inline_link_clicks: "40",
            actions: [],
          },
        ],
        paging: {},
      });
    };
    const resultado = await leerMetaCuenta({
      cuenta: "act_999",
      token: "token-sintetico",
      buscar,
    });
    expect(resultado.campanas[0]).toMatchObject({ id: "c1", clics: 40 });
  });

  it("devuelve 0 si inline_link_clicks falta o es null aunque clicks venga informado", async () => {
    const buscar = async (url: URL) => {
      if (url.pathname.endsWith("/campaigns")) {
        return respuesta({
          data: [
            {
              id: "c1",
              name: "CAMPAÑA SIN INLINE",
              objective: "OUTCOME_LEADS",
              status: "ACTIVE",
              effective_status: "ACTIVE",
              start_time: "2026-12-01T00:00:00+0000",
            },
            {
              id: "c2",
              name: "CAMPAÑA INLINE NULL",
              objective: "OUTCOME_LEADS",
              status: "ACTIVE",
              effective_status: "ACTIVE",
              start_time: "2026-12-01T00:00:00+0000",
            },
          ],
          paging: {},
        });
      }
      if (url.searchParams.get("time_increment") === "1") {
        return respuesta({ data: [], paging: {} });
      }
      return respuesta({
        data: [
          { campaign_id: "c1", spend: "10", clicks: "500", actions: [] },
          { campaign_id: "c2", spend: "10", clicks: "500", inline_link_clicks: null, actions: [] },
        ],
        paging: {},
      });
    };
    const resultado = await leerMetaCuenta({
      cuenta: "act_999",
      token: "token-sintetico",
      buscar,
    });
    const c1 = resultado.campanas.find((c: { id: string }) => c.id === "c1");
    const c2 = resultado.campanas.find((c: { id: string }) => c.id === "c2");
    expect(c1.clics).toBe(0);
    expect(c2.clics).toBe(0);
  });

  it("acumula inline_link_clicks entre filas de insight de la misma campaña", async () => {
    const buscar = async (url: URL) => {
      if (url.pathname.endsWith("/campaigns")) {
        return respuesta({
          data: [
            {
              id: "c1",
              name: "CAMPAÑA ACUMULADA",
              objective: "OUTCOME_LEADS",
              status: "ACTIVE",
              effective_status: "ACTIVE",
              start_time: "2026-12-01T00:00:00+0000",
            },
          ],
          paging: {},
        });
      }
      if (url.searchParams.get("time_increment") === "1") {
        return respuesta({
          data: [
            { campaign_id: "c1", date_start: "2026-12-10", spend: "5", clicks: "500", inline_link_clicks: "10", actions: [] },
            { campaign_id: "c1", date_start: "2026-12-11", spend: "5", clicks: "500", inline_link_clicks: "15", actions: [] },
          ],
          paging: {},
        });
      }
      return respuesta({
        data: [
          { campaign_id: "c1", spend: "5", clicks: "500", inline_link_clicks: "40", actions: [] },
          { campaign_id: "c1", spend: "5", clicks: "500", inline_link_clicks: "10", actions: [] },
        ],
        paging: {},
      });
    };
    const resultado = await leerMetaCuenta({
      cuenta: "act_999",
      token: "token-sintetico",
      buscar,
    });
    expect(resultado.campanas[0]).toMatchObject({ id: "c1", gasto: 10, clics: 50 });
  });
});

describe("metricas/meta · reintentos ante errores transitorios de Meta", () => {
  it("reintenta code 1 (subcode 99) dos veces y devuelve los datos en el tercer intento", async () => {
    let llamadas = 0;
    const esperas: number[] = [];
    const buscar = async (url: URL) => {
      llamadas += 1;
      if (llamadas <= 2) {
        return respuestaError(1, {
          subcodigo: 99,
          mensaje: "An unknown error occurred",
        });
      }
      if (url.pathname.endsWith("/campaigns")) {
        return respuesta({
          data: [
            {
              id: "c1",
              name: "CAMPAÑA SINTÉTICA",
              objective: "OUTCOME_LEADS",
              status: "ACTIVE",
              effective_status: "ACTIVE",
              start_time: "2026-12-01T00:00:00+0000",
            },
          ],
          paging: {},
        });
      }
      if (url.searchParams.get("time_increment") === "1") {
        return respuesta({
          data: [
            { campaign_id: "c1", date_start: "2026-12-10", spend: "12.5", clicks: "500", inline_link_clicks: "7", actions: [] },
          ],
          paging: {},
        });
      }
      return respuesta({
        data: [{ campaign_id: "c1", spend: "12.5", clicks: "500", inline_link_clicks: "7", actions: [] }],
        paging: {},
      });
    };

    const resultado = await leerMetaCuenta({
      cuenta: "act_999",
      token: "token-sintetico",
      buscar,
      dormir: async (ms: number) => {
        esperas.push(ms);
      },
    });

    expect(resultado.campanas).toHaveLength(1);
    expect(resultado.campanas[0]).toMatchObject({ id: "c1", gasto: 12.5, clics: 7 });
    expect(resultado.diario).toEqual({ "2026-12-10": { c1: 12.5 } });
    expect(llamadas).toBe(5);
    expect(esperas).toHaveLength(2);
    expect(esperas[0]).toBeGreaterThanOrEqual(1000);
    expect(esperas[0]).toBeLessThanOrEqual(1250);
    expect(esperas[1]).toBeGreaterThanOrEqual(2000);
    expect(esperas[1]).toBeLessThanOrEqual(2500);
  });

  it.each([2, 4, 17, 613, 80000, 80004])(
    "reintenta el error Graph transitorio con code %i",
    async (codigo) => {
      let llamadas = 0;
      const esperas: number[] = [];
      const buscar = async () => {
        llamadas += 1;
        return llamadas === 1 ? respuestaError(codigo) : respuestaVacia();
      };

      const resultado = await leerMetaCuenta({
        cuenta: "act_999",
        token: "token-sintetico",
        buscar,
        dormir: async (ms: number) => {
          esperas.push(ms);
        },
      });

      expect(resultado).toEqual({ campanas: [], diario: {} });
      expect(llamadas).toBe(4);
      expect(esperas).toHaveLength(1);
    },
  );

  it("reintenta cuando el error trae is_transient: true", async () => {
    let llamadas = 0;
    const esperas: number[] = [];
    const buscar = async () => {
      llamadas += 1;
      return llamadas === 1
        ? respuestaError(999, { isTransient: true })
        : respuestaVacia();
    };

    const resultado = await leerMetaCuenta({
      cuenta: "act_999",
      token: "token-sintetico",
      buscar,
      dormir: async (ms: number) => {
        esperas.push(ms);
      },
    });

    expect(resultado).toEqual({ campanas: [], diario: {} });
    expect(llamadas).toBe(4);
    expect(esperas).toHaveLength(1);
  });

  it.each([500, 503])("reintenta un error HTTP %i sin code de error", async (estado) => {
    let llamadas = 0;
    const esperas: number[] = [];
    const buscar = async () => {
      llamadas += 1;
      return llamadas === 1
        ? respuestaError(undefined, { estado, mensaje: `HTTP ${estado}` })
        : respuestaVacia();
    };

    const resultado = await leerMetaCuenta({
      cuenta: "act_999",
      token: "token-sintetico",
      buscar,
      dormir: async (ms: number) => {
        esperas.push(ms);
      },
    });

    expect(resultado).toEqual({ campanas: [], diario: {} });
    expect(llamadas).toBe(4);
    expect(esperas).toHaveLength(1);
  });

  it.each([190, 200, 10])(
    "no reintenta el error definitivo con code %i",
    async (codigo) => {
      let llamadas = 0;
      const esperas: number[] = [];
      const buscar = async () => {
        llamadas += 1;
        return respuestaError(codigo);
      };

      await expect(
        leerMetaCuenta({
          cuenta: "act_999",
          token: "token-sintetico",
          buscar,
          dormir: async (ms: number) => {
            esperas.push(ms);
          },
        }),
      ).rejects.toThrow(`code ${codigo}`);

      expect(llamadas).toBe(1);
      expect(esperas).toHaveLength(0);
    },
  );

  it("agota los 3 reintentos con esperas 1s/2s/4s y propaga el último error", async () => {
    let llamadas = 0;
    const esperas: number[] = [];
    const buscar = async () => {
      llamadas += 1;
      return respuestaError(1, {
        subcodigo: 99,
        mensaje: "An unknown error occurred",
      });
    };

    await expect(
      leerMetaCuenta({
        cuenta: "act_999",
        token: "token-sintetico",
        buscar,
        dormir: async (ms: number) => {
          esperas.push(ms);
        },
      }),
    ).rejects.toThrow("An unknown error occurred (code 1, subcode 99)");

    expect(llamadas).toBe(4);
    expect(esperas).toHaveLength(3);
    expect(esperas[0]).toBeGreaterThanOrEqual(1000);
    expect(esperas[0]).toBeLessThanOrEqual(1250);
    expect(esperas[1]).toBeGreaterThanOrEqual(2000);
    expect(esperas[1]).toBeLessThanOrEqual(2500);
    expect(esperas[2]).toBeGreaterThanOrEqual(4000);
    expect(esperas[2]).toBeLessThanOrEqual(5000);
  });
});
