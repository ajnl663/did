import React from "react";
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from "react-native";
import { getTranslations, SupportedLanguage } from "../i18n/translations.js";
import { didworkTheme } from "../theme/didworkTheme.js";
import { StoredCredential, summarizeCredentials } from "../wallet/walletStore.js";

interface DashboardProps {
  language: SupportedLanguage;
  credentials: StoredCredential[];
  onScanQr: () => void;
  onSelectCredential: (cred: StoredCredential) => void;
}

export const DashboardScreen: React.FC<DashboardProps> = ({
  language,
  credentials,
  onScanQr,
  onSelectCredential,
}) => {
  const t = getTranslations(language);
  const summary = summarizeCredentials(credentials);

  return (
    <ScrollView style={styles.container}>
      <Text style={styles.title}>{t.dashboardTitle}</Text>

      <View style={styles.summaryGrid}>
        <View style={styles.summaryCard}>
          <Text style={styles.count}>{summary.total}</Text>
          <Text style={styles.cardLabel}>🪪 {t.totalCredentials}</Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.count}>{summary.byCategory.identity}</Text>
          <Text style={styles.cardLabel}>👤 {t.identity}</Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.count}>{summary.byCategory.work_history}</Text>
          <Text style={styles.cardLabel}>🧱 {t.workHistory}</Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.count}>{summary.byCategory.skill}</Text>
          <Text style={styles.cardLabel}>🛠️ {t.skill}</Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={styles.count}>{summary.byCategory.welfare_eligibility}</Text>
          <Text style={styles.cardLabel}>🏛️ {t.welfare}</Text>
        </View>
      </View>

      <TouchableOpacity style={styles.scanBtn} onPress={onScanQr}>
        <Text style={styles.scanBtnText}>📷 {t.scanQr}</Text>
      </TouchableOpacity>

      {credentials.map((cred) => (
        <TouchableOpacity
          key={cred.credentialId}
          style={styles.credCard}
          onPress={() => onSelectCredential(cred)}
        >
          <Text style={styles.credTitle}>{cred.credentialType.toUpperCase()}</Text>
          <Text style={styles.credMeta}>
            {t.issuerLabel}: {cred.issuerName} ({t.tierLabel} {cred.issuerTier})
          </Text>
          <Text style={styles.credMeta}>
            {t.expiresLabel}: {cred.expiresAt ?? "—"} | {cred.status}
          </Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: didworkTheme.colors.background },
  title: {
    fontSize: 24,
    fontWeight: "700",
    color: didworkTheme.colors.textPrimary,
    marginBottom: 16,
  },
  summaryGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 16,
  },
  summaryCard: {
    width: "48%",
    backgroundColor: "#FFFFFF",
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  count: { fontSize: 22, fontWeight: "700", color: didworkTheme.colors.primary },
  cardLabel: { fontSize: 13, color: didworkTheme.colors.textSecondary, marginTop: 4 },
  scanBtn: {
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: didworkTheme.colors.primary,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 16,
  },
  scanBtnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  credCard: {
    backgroundColor: "#FFFFFF",
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    marginBottom: 10,
  },
  credTitle: { fontSize: 15, fontWeight: "700", color: didworkTheme.colors.textPrimary },
  credMeta: { fontSize: 13, color: didworkTheme.colors.textSecondary, marginTop: 4 },
});
