import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { getTranslations, SupportedLanguage } from "../i18n/translations.js";
import { didworkTheme } from "../theme/didworkTheme.js";
import { SelectiveDisclosureConsent } from "../wallet/walletStore.js";

interface ConsentScreenProps {
  language: SupportedLanguage;
  consent: SelectiveDisclosureConsent;
  onApprove: () => void;
  onReject: () => void;
}

export const ConsentScreen: React.FC<ConsentScreenProps> = ({
  language,
  consent,
  onApprove,
  onReject,
}) => {
  const t = getTranslations(language);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t.consentTitle}</Text>
      <Text style={styles.subtitle}>
        {consent.verifierName} {t.verifierAsking}
      </Text>
      {consent.purpose && <Text style={styles.purpose}>{consent.purpose}</Text>}

      <View style={styles.box}>
        <Text style={styles.boxHeader}>{t.claimsToShare}</Text>
        {Object.entries(consent.disclosedAttributes).map(([k, v]) => (
          <Text key={k} style={styles.claimRow}>
            • {k}: {String(v)}
          </Text>
        ))}
        {consent.predicateResults.map((p) => (
          <Text key={p.attribute} style={styles.claimRow}>
            • {p.attribute} {p.operator} {p.threshold} ({p.satisfied ? "✅" : "❌"})
          </Text>
        ))}
      </View>

      <View style={styles.actions}>
        <TouchableOpacity style={styles.rejectBtn} onPress={onReject}>
          <Text style={styles.rejectText}>{t.reject}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.approveBtn} onPress={onApprove}>
          <Text style={styles.approveText}>{t.approve}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, backgroundColor: didworkTheme.colors.background },
  title: { fontSize: 24, fontWeight: "700", color: didworkTheme.colors.textPrimary },
  subtitle: { fontSize: 15, color: didworkTheme.colors.textSecondary, marginTop: 8 },
  purpose: { fontSize: 14, color: "#0369A1", marginTop: 6 },
  box: {
    marginTop: 20,
    backgroundColor: "#FFFFFF",
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  boxHeader: { fontWeight: "700", marginBottom: 8, color: didworkTheme.colors.textPrimary },
  claimRow: { fontSize: 14, color: didworkTheme.colors.textSecondary, marginVertical: 4 },
  actions: { flexDirection: "row", gap: 12, marginTop: 24 },
  rejectBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
    justifyContent: "center",
    alignItems: "center",
  },
  rejectText: { fontWeight: "700", color: didworkTheme.colors.textPrimary },
  approveBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: didworkTheme.colors.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  approveText: { fontWeight: "700", color: "#FFFFFF" },
});
