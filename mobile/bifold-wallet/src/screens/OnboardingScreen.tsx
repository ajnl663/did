import React, { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from "react-native";
import { getTranslations, SupportedLanguage } from "../i18n/translations.js";
import { didworkTheme } from "../theme/didworkTheme.js";
import { validatePinFormat } from "../wallet/walletStore.js";

interface OnboardingProps {
  onComplete: (config: {
    language: SupportedLanguage;
    pin: string;
    biometricsEnabled: boolean;
  }) => void;
  onSpeak?: (text: string, lang: SupportedLanguage) => void;
}

export const OnboardingScreen: React.FC<OnboardingProps> = ({
  onComplete,
  onSpeak,
}) => {
  const [language, setLanguage] = useState<SupportedLanguage>("en");
  const [pin, setPin] = useState("");
  const [biometricsEnabled, setBiometricsEnabled] = useState(true);
  const t = getTranslations(language);

  const handleContinue = () => {
    if (!validatePinFormat(pin)) return;
    onComplete({ language, pin, biometricsEnabled });
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t.welcomeTitle}</Text>
      <Text style={styles.subtitle}>{t.welcomeSubtitle}</Text>

      {onSpeak && (
        <TouchableOpacity
          style={styles.voiceBtn}
          onPress={() => onSpeak(`${t.welcomeTitle}. ${t.welcomeSubtitle}`, language)}
        >
          <Text style={styles.voiceText}>🔊 {t.spokenGuidanceLabel}</Text>
        </TouchableOpacity>
      )}

      <Text style={styles.label}>{t.selectLanguage}</Text>
      <View style={styles.langRow}>
        {(
          [
            { code: "en", label: "English" },
            { code: "hi", label: "हिन्दी" },
            { code: "mr", label: "मराठी" },
          ] as const
        ).map((item) => (
          <TouchableOpacity
            key={item.code}
            style={[
              styles.langBtn,
              language === item.code && styles.langBtnActive,
            ]}
            onPress={() => setLanguage(item.code)}
          >
            <Text
              style={[
                styles.langText,
                language === item.code && styles.langTextActive,
              ]}
            >
              {item.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={styles.label}>{t.createPin}</Text>
      <TextInput
        style={styles.input}
        value={pin}
        onChangeText={setPin}
        keyboardType="numeric"
        maxLength={6}
        secureTextEntry
        placeholder="••••••"
      />

      <TouchableOpacity
        style={styles.bioToggle}
        onPress={() => setBiometricsEnabled(!biometricsEnabled)}
      >
        <Text style={styles.bioText}>
          {biometricsEnabled ? "✅" : "⬜"} {t.enableBiometrics}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[
          styles.primaryBtn,
          !validatePinFormat(pin) && styles.primaryBtnDisabled,
        ]}
        disabled={!validatePinFormat(pin)}
        onPress={handleContinue}
      >
        <Text style={styles.primaryBtnText}>{t.walletReady}</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    backgroundColor: didworkTheme.colors.background,
    justifyContent: "center",
  },
  title: {
    fontSize: 26,
    fontWeight: "700",
    color: didworkTheme.colors.textPrimary,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 15,
    color: didworkTheme.colors.textSecondary,
    marginBottom: 20,
  },
  voiceBtn: {
    padding: 12,
    backgroundColor: "#E0F2FE",
    borderRadius: 10,
    marginBottom: 16,
  },
  voiceText: { color: "#0369A1", fontWeight: "600" },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: didworkTheme.colors.textPrimary,
    marginTop: 12,
    marginBottom: 8,
  },
  langRow: { flexDirection: "row", gap: 10 },
  langBtn: {
    flex: 1,
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    backgroundColor: "#FFFFFF",
  },
  langBtnActive: {
    backgroundColor: didworkTheme.colors.primary,
    borderColor: didworkTheme.colors.primary,
  },
  langText: { fontWeight: "600", color: didworkTheme.colors.textPrimary },
  langTextActive: { color: "#FFFFFF" },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 18,
    backgroundColor: "#FFFFFF",
  },
  bioToggle: { marginTop: 16, minHeight: 48, justifyContent: "center" },
  bioText: { fontSize: 15, color: didworkTheme.colors.textPrimary },
  primaryBtn: {
    marginTop: 20,
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: didworkTheme.colors.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  primaryBtnDisabled: { opacity: 0.5 },
  primaryBtnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
});
