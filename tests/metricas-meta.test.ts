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

describe("metricas/meta · lectura de campañas, insights y gasto diario", () => {
  it("normaliza campañas, extrae mensajes y fija fin al último día con gasto", async () => {
    const urls: string[] = [];
    const cabeceras: Array<Record<string, string>> = [];
    const buscar = async (url: URL, init: RequestInit) => {
      urls.push(String(url));
      cabeceras.push((init.headers ?? {}) as Record<string, string>);
      const params = url.searchParams;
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
            { campaign_id: "c1", date_start: "2026-12-10", spend: "10.5", clicks: "20", actions: [] },
            { campaign_id: "c2", date_start: "2026-11-02", spend: "2", clicks: "4", actions: [] },
            { campaign_id: "c2", date_start: "2026-11-03", spend: "3", clicks: "4", actions: [] },
            { campaign_id: "c2", date_start: "2026-11-04", spend: "0", clicks: "0", actions: [] },
          ],
          paging: {},
        });
      }
      return respuesta({
        data: [
          {
            campaign_id: "c1",
            spend: "10.5",
            clicks: "20",
            actions: [
              { action_type: "onsite_conversion.messaging_conversation_started_7d", value: "3" },
            ],
          },
          { campaign_id: "c2", spend: "5", clicks: "4", actions: [] },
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
      clics: 20,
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
