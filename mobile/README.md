# Mobile Push Test (Expo Go)

App mínima para probar push de leads sin Apple Developer ni Play Console.

## Uso

```bash
cd clinicas/apps/mobile
npm install
npx expo start
```

- Android: instalá Expo Go del Play Store, escaneá el QR.
- iPhone: instalá Expo Go del App Store, escaneá el QR.
- Aceptá permiso de notificaciones. La pantalla muestra tu
  `ExponentPushToken[...]`.
- Pegalo en `clinicas/apps/.env` (solo local) y en Cloudflare
  Workers → Variables como `EXPO_PUSH_TOKENS`.
- Mandá un lead desde la landing → tiene que llegar push con
  nombre + teléfono.

## Notas

- No toca el build web: Astro/Cloudflare ignoran `mobile/`
  (`tsconfig` solo incluye `src, functions, tests`).
- `mobile/` tiene su propio `package.json`. Instalá adentro,
  no en la raíz.
- Cuando quieras APK para repartir por archivo:
  `eas build -p android --profile preview`.
- Android push remoto NO anda en Expo Go desde SDK 53 (lo sacó Expo).
  Para probar push en Android necesitás development build:
  1. Creá proyecto en Firebase Console, agregá app Android con
     package `com.publiparadentistas.push`, bajá `google-services.json`
     a `mobile/google-services.json`.
  2. `npm i -g eas-cli && eas login && eas build:configure`
  3. `eas build -p android --profile development` → te da un APK.
     Instalalo por archivo, luego `npx expo start --dev-client` y escaneá.
  4. Ese APK sí recibe push remoto vía tu Worker + Expo Push.
- iPhone con Expo Go sí sigue recibiendo push remoto: probá ahí
  mientras sale el dev build de Android.
- IPA real para iPhone fuera de Expo Go = Apple Developer $99 + TestFlight.
