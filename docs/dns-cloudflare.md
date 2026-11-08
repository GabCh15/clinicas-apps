# DNS de clínicas en Cloudflare

Regla operativa de la zona `publiparadentistas.com`. Se aplica a toda landing
de clínica, sin excepciones que no estén escritas aquí.

Cuenta de Cloudflare: `f43f44aab3055de21135ed680a8d0b1c`
Zona: `64f08b253d965f40d3023bb75dcdea5f`

## La regla

**Toda landing de clínica es un CNAME de solo DNS (`DNS only`) a su
`*.pages.dev`. Nunca proxied.**

Sin proxy, el visitante resuelve el host directamente contra el borde de Pages
(`172.66.x.x`) y no toca la IP del par *anycast* de la zona
(`104.21.68.181` / `172.67.197.141`). Con proxy, todo el tráfico de la clínica
depende de que la red del visitante alcance ese par, y basta con que una red no
lo alcance para que la landing quede inaccesible aunque `*.pages.dev` cargue
perfectamente.

Hosts auditados y su estado esperado (`scripts/dns-expectations.mjs`):

| Host | Proyecto de Pages | Esperado |
| --- | --- | --- |
| `goi` | `clinica-goi` | 200 |
| `sanchez-arranz` | `clinica-sanchez-arranz` | 200 |
| `dentalara` | `clinica-dentalara` | 200 |
| `doctor-touron` | `clinica-doctor-touron` | 200 |
| `fades` | `clinica-fades` | 200 |
| `barbara-lizaur` | `clinica-barbara-lizaur` | 200 |
| `trinidad-fonolla` | `clinica-trinidad-fonolla` | 200 |
| `kp-dental` | `clinica-kp-dental` | 200 |
| `panel` | `panel-publiparadentistas` | 302 |
| `www` | `laurachvs` | 200 |

`panel` responde 302 porque redirige al login: es correcto y por eso su estado
esperado no es 200. La auditoría compara cada host contra **su** `expect`, no
contra un 200 fijo.

### Las tres excepciones

1. **La raíz de zona, `publiparadentistas.com`, queda proxied.** Un CNAME en la
   raíz solo existe con el aplanado de Cloudflare, y un registro A directo a las
   IPs del borde de Pages se rechaza con el error 1000 *"DNS points to prohibited
   IP"* (verificado). Como el contenido del apex es el de `laurachvs`, el host
   auditable de ese contenido es `www`, que sí es un CNAME de solo DNS.
2. **cPanel: `cpanel`, `cpcalendars`, `cpcontacts`, `webdisk`, `webmail`, `whm`
   quedan proxied.** El servidor de cPanel presenta el certificado
   `CN=www.publiparadentistas.com.creativebrainly.com`, que no cubre ninguno de
   esos nombres. Sin proxy, el navegador daría advertencia de certificado: el
   proxy es lo que pone un certificado válido delante.
3. **Nada más.** Cualquier otro host proxied es un incumplimiento de esta regla,
   no una excepción pendiente de documentar.

Pendiente de decisión, sin tocar: `ftp` y `mail` son CNAME al apex y devuelven
522. Están roto de antes de este documento y no forman parte de la regla de
landings.

## Por qué: el incidente del 2026-11-07

Dos personas, en redes distintas (Madrid y Solsona), recibían
`ERR_CONNECTION_TIMED_OUT` en **todos** los dominios de clínica, mientras
`*.pages.dev` cargaba con normalidad en las mismas máquinas. Es decir: no era el
sitio, era la ruta hasta él.

Se descartó el DNS antes de tocar nada: 15 nodos externos resolvían esos nombres
correctamente, la zona no tiene DNSSEC y no había listas de bloqueo implicadas.
La resolución era correcta; lo que no llegaba era el paquete. Sus redes no
alcanzaban el par de IPs de la zona.

Causa: las landings estaban proxied. El tráfico de todas las clínicas pasaba por
el mismo par de IPs de Cloudflare, y una red que no alcanza ese par pierde todos
los dominios a la vez. Arreglo: quitar el proxy de cada landing y dejarlas como
CNAME de solo DNS a su proyecto de Pages. Desde entonces resuelven al borde de
Pages y ninguna red depende ya de ese par.

Caso hermano, el mismo día: `www.publiparadentistas.com` devolvía 522 porque su
CNAME apuntaba al apex proxied y Pages no tenía ese host declarado. Se agregó
`www.publiparadentistas.com` como dominio propio del proyecto `laurachvs` y quedó
en 200, sin proxy. Un CNAME correcto hacia un host que el proyecto de Pages no
conoce también rompe: el registro y el dominio propio se dan de alta juntos.

## Cómo comprobarlo

```bash
npm run audit:dns
```

El script (`scripts/audit-dns.mjs`) lee DNS por DoH, compara las IPs de cada host
con las de su `*.pages.dev` y pide la página para contrastar el estado HTTP con
el `expect` de ese host. No modifica nada.

Códigos de salida:

- `0`: los 10 hosts cumplen la regla.
- `1`: al menos un host no cumple (el fallo se detalla por host).
- `2`: la auditoría no pudo terminar (por ejemplo, DoH no responde). No es un
  veredicto sobre el DNS de las clínicas: hay que repetirla.

Qué significa cada fallo:

- **`probablemente sigue proxied`** — el host resuelve a IPs que su proyecto de
  Pages no devuelve, y habitualmente son las del par de la zona. Arreglo: en
  Cloudflare, DNS → el registro del host → desactivar el proxy (nube naranja a
  gris, `DNS only`), dejando el CNAME apuntando al proyecto de Pages.
- **`el proyecto cambió de IPs`** — hay coincidencia parcial: el host resuelve a
  una IP del borde y a otra que ya no. No es un problema de proxy: el borde del
  proyecto se movió. Arreglo: corregir el destino del CNAME para que vuelva a
  seguir al proyecto.
- **`no resuelve`** — el host no tiene registro A. Arreglo: crear el CNAME de
  solo DNS a `<proyecto>.pages.dev`.
- **`el proyecto de Pages no resuelve`** — el proyecto no existe o está mal
  nombrado. Arreglo: corregir el nombre del proyecto en la lista de auditados o
  en Cloudflare.
- **`responde N y se esperaba M`** — la IP y el proyecto están bien; lo que no
  cuadra es la página. Si es un 522, el CNAME apunta a un host que el proyecto
  de Pages no tiene declarado como dominio propio: agrégalo en Pages → Custom
  domains.

Las excepciones proxied se imprimen al final como notas informativas: nunca
cuentan como fallo.

## Checklist para una clínica nueva

1. **Crear el registro como CNAME de solo DNS.** En Cloudflare, en la zona
   `publiparadentistas.com`: tipo CNAME, nombre `<slug>`, destino
   `clinica-<slug>.pages.dev`, proxy **desactivado** (`DNS only`).
2. **Agregar el dominio propio en el proyecto de Pages.** En el proyecto
   `clinica-<slug>`: Custom domains → `<slug>.publiparadentistas.com`. Sin este
   paso el CNAME existe pero Pages no sirve el host, y la respuesta es 522.
3. **Correr la auditoría.** Añade el host a `AUDITED_HOSTS` en
   `scripts/dns-expectations.mjs` con su `expect` real y ejecuta
   `npm run audit:dns`. La clínica no está terminada hasta que sale `0`.

Si el host nuevo necesita proxy por una razón medida (certificado ajeno, raíz de
zona), no lo dejes proxied en silencio: añádelo a `PROXIED_EXCEPTIONS` con la
razón. Las excepciones se justifican, no se heredan.
