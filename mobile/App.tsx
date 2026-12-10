import { useEffect, useRef, useState } from "react";
import { Button, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";

// Foreground: muestra alerta + sonido igual que background.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("leads", {
    name: "Leads",
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    sound: "default",
  });
}

export default function App() {
  const [token, setToken] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [lastTitle, setLastTitle] = useState<string>("");
  const [lastBody, setLastBody] = useState<string>("");
  const [lastData, setLastData] = useState<string>("");
  const listeners = useRef<Array<Notifications.Subscription>>([]);

  useEffect(() => {
    (async () => {
      try {
        if (!Device.isDevice) {
          setError("Usá un teléfono físico con Expo Go (el simulador no recibe push).");
          return;
        }
        await ensureAndroidChannel();
        const { status: current } = await Notifications.getPermissionsAsync();
        const finalStatus =
          current === "granted"
            ? current
            : (await Notifications.requestPermissionsAsync()).status;
        if (finalStatus !== "granted") {
          setError("Sin permiso de notificaciones: activalo en Ajustes.");
          return;
        }
        // Dev con Expo Go: sin projectId anda. En EAS propio pedirá projectId.
        const t = await Notifications.getExpoPushTokenAsync();
        setToken(t.data);
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo obtener el token");
      }
    })();

    const received = Notifications.addNotificationReceivedListener((n) => {
      setLastTitle(n.request.content.title ?? "");
      setLastBody(n.request.content.body ?? "");
      setLastData(JSON.stringify(n.request.content.data ?? {}));
    });
    const tapped = Notifications.addNotificationResponseReceivedListener((r) => {
      setLastTitle(r.notification.request.content.title ?? "");
      setLastBody(r.notification.request.content.body ?? "");
      setLastData(JSON.stringify(r.notification.request.content.data ?? {}));
    });
    listeners.current = [received, tapped];
    return () => {
      for (const s of listeners.current) s.remove();
    };
  }, []);

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      <ScrollView contentContainerStyle={styles.inner}>
        <Text style={styles.h1}>Clínicas · Push test</Text>
        <Text style={styles.p}>
          1. Copiá este token a tu .env y a Cloudflare como EXPO_PUSH_TOKENS.{"\n"}
          2. Mandá un lead de prueba desde la landing.{"\n"}
          3. Tiene que vibrar igual que WhatsApp.
        </Text>
        {error ? <Text style={styles.err}>{error}</Text> : null}
        <Text style={styles.label}>Expo Push Token</Text>
        <Text selectable style={styles.token}>
          {token || "obteniendo…"}
        </Text>
        <View style={styles.gap} />
        <Button
          title="Copiar instrucciones"
          onPress={() => {
            setLastTitle("Cómo probar");
            setLastBody("EXPO_PUSH_TOKENS=<pegar token> → mandar lead → push");
            setLastData("");
          }}
        />
        <View style={styles.gap} />
        <Text style={styles.label}>Última notificación</Text>
        <Text style={styles.p}>Título: {lastTitle || "—"}</Text>
        <Text style={styles.p}>Cuerpo: {lastBody || "—"}</Text>
        <Text style={styles.p}>Data: {lastData || "—"}</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc", paddingTop: 56 },
  inner: { padding: 20, gap: 8 },
  h1: { fontSize: 22, fontWeight: "700", color: "#0f172a" },
  p: { fontSize: 14, color: "#334155", lineHeight: 20 },
  label: { fontSize: 12, fontWeight: "700", color: "#64748b", marginTop: 12 },
  token: { fontSize: 13, color: "#0f172a", backgroundColor: "#e2e8f0", padding: 12, borderRadius: 8 },
  err: { fontSize: 13, color: "#b91c1c", backgroundColor: "#fee2e2", padding: 10, borderRadius: 8 },
  gap: { height: 8 },
});
