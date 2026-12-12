# Copia de respaldo de las altas

Una fila puede desaparecer de la hoja: pisada por otra alta, borrada a mano,
arrastrada en una migración. La hoja es la fuente, pero no es la única copia.

## Qué se guarda

Cada alta guardada deja una línea en un fichero del servidor:

```
/srv/clinicas/<slug>/altas/altas-2026-12-12.jsonl
{"fecha":"2026-12-12T08:06:07.000Z","clinic":"goi","id":"goi-b6ef…","nombre":"…","telefono":"…","slug":"navidad"}
```

- **Sí**: `clinic`, `id` de la fila, `fecha`, `nombre`, `telefono`, `slug`.
- **No**: el motivo de consulta ni ninguna respuesta clínica. El motivo es dato
  de salud (categoría especial del RGPD) y no se guarda «por si acaso» en texto
  plano. Con el nombre y el móvil se localiza al paciente; el resto sigue en la
  hoja, que sí tiene control de acceso y propietario.
- Tampoco se copian las corridas del smoke: son filas de mentira que además se
  borran.

## Reglas del fichero

| Regla | Por qué |
| --- | --- |
| Un fichero por día | Crece sin reescribir y se borra por fecha, sin índices |
| Permisos `0600`, carpeta `0700` | Sólo el proceso que escribe y root lo leen |
| Se conserva **30 días** | Basta para reconstruir un lead reciente; más tiempo es exposición sin uso |
| La purga corre al escribir, como mucho una vez por hora | No hay cron que mantener y una alta no paga un `readdir` |
| Un fallo del disco **no** tumba el alta | La hoja ya tiene el lead; se avisa con `altas_sin_copia:<clínica>`, sin datos |

## Dónde se enciende

- `ALTAS_DIR` fija la carpeta (por defecto `<cwd>/altas`, que en el VPS es
  `/srv/clinicas/<slug>/altas`).
- `ALTAS_COPIA=off` lo apaga, y en pruebas (`NODE_ENV=test`) nunca escribe.

## Cómo se recupera un lead

```bash
grep -h "609010759" /srv/clinicas/goi/altas/*.jsonl
```

La línea da `id`, `nombre`, `telefono`, `slug` y la hora exacta del alta: con eso
se reconstruye la fila en `LEADS` y se comprueba con el `lead_id`.

## Parecido pero distinto

Cuando el guardado **falla** no hay fila, así que el aviso de emergencia
(`LEAD_SIN_GUARDAR` + la fila entera en el log + correo interno) sigue siendo la
copia: ese sí lleva todo, porque si no, no queda nada. Esta carpeta es el
respaldo de las altas que **sí** se guardaron.
