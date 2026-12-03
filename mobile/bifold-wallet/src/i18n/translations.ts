export type SupportedLanguage = "en" | "hi" | "mr";

export interface WalletTranslations {
  welcomeTitle: string;
  welcomeSubtitle: string;
  selectLanguage: string;
  createPin: string;
  enableBiometrics: string;
  walletReady: string;
  dashboardTitle: string;
  totalCredentials: string;
  identity: string;
  workHistory: string;
  skill: string;
  welfare: string;
  scanQr: string;
  consentTitle: string;
  verifierAsking: string;
  claimsToShare: string;
  approve: string;
  reject: string;
  issuerLabel: string;
  tierLabel: string;
  expiresLabel: string;
  spokenGuidanceLabel: string;
}

export const translations: Record<SupportedLanguage, WalletTranslations> = {
  en: {
    welcomeTitle: "Welcome to DIDWORK",
    welcomeSubtitle: "Your work, skills, and welfare records in your own hands.",
    selectLanguage: "Choose Language",
    createPin: "Create 6-digit PIN",
    enableBiometrics: "Enable Fingerprint / Face Unlock",
    walletReady: "Wallet Ready",
    dashboardTitle: "My Credentials",
    totalCredentials: "Total Credentials",
    identity: "Identity",
    workHistory: "Work History",
    skill: "Skills",
    welfare: "Welfare Eligibility",
    scanQr: "Scan QR Code",
    consentTitle: "Share Information?",
    verifierAsking: "is requesting proof of:",
    claimsToShare: "Only these details will be shared:",
    approve: "Approve & Share",
    reject: "Decline",
    issuerLabel: "Issued by",
    tierLabel: "Trust Tier",
    expiresLabel: "Valid until",
    spokenGuidanceLabel: "Listen to instructions",
  },
  hi: {
    welcomeTitle: "DIDWORK में आपका स्वागत है",
    welcomeSubtitle: "आपके काम, कौशल और कल्याण के प्रमाण आपके अपने फोन में।",
    selectLanguage: "भाषा चुनें",
    createPin: "6-अंकों का पिन बनाएं",
    enableBiometrics: "फिंगरप्रिंट / फेस अनलॉक चालू करें",
    walletReady: "वॉलेट तैयार है",
    dashboardTitle: "मेरे प्रमाणपत्र",
    totalCredentials: "कुल प्रमाणपत्र",
    identity: "पहचान",
    workHistory: "कार्य अनुभव",
    skill: "कौशल",
    welfare: "कल्याण पात्रता",
    scanQr: "QR कोड स्कैन करें",
    consentTitle: "जानकारी साझा करें?",
    verifierAsking: "निम्नलिखित प्रमाण मांग रहा है:",
    claimsToShare: "केवल ये विवरण साझा किए जाएंगे:",
    approve: "मंज़ूर करें और साझा करें",
    reject: "अस्वीकार करें",
    issuerLabel: "जारीकर्ता",
    tierLabel: "विश्वास स्तर",
    expiresLabel: "वैधता",
    spokenGuidanceLabel: "निर्देश सुनें",
  },
  mr: {
    welcomeTitle: "DIDWORK मध्ये आपले स्वागत आहे",
    welcomeSubtitle: "तुमचे काम, कौशल्य आणि कल्याण पुरावे तुमच्या स्वतःच्या फोनमध्ये.",
    selectLanguage: "भाषा निवडा",
    createPin: "६-अंकी पिन तयार करा",
    enableBiometrics: "फिंगरप्रिंट / फेस अनलॉक सुरू करा",
    walletReady: "वॉलेट तयार आहे",
    dashboardTitle: "माझी प्रमाणपत्रे",
    totalCredentials: "एकूण प्रमाणपत्रे",
    identity: "ओळख",
    workHistory: "कामाचा अनुभव",
    skill: "कौशल्ये",
    welfare: "कल्याण पात्रता",
    scanQr: "QR कोड स्कॅन करा",
    consentTitle: "माहिती शेअर करायची का?",
    verifierAsking: "खालील पुरावा मागत आहे:",
    claimsToShare: "फक्त हीच माहिती शेअर केली जाईल:",
    approve: "मंजूर करा आणि शेअर करा",
    reject: "नकार द्या",
    issuerLabel: "जारीकर्ता",
    tierLabel: "विश्वास स्तर",
    expiresLabel: "वैधता",
    spokenGuidanceLabel: "सूचना ऐका",
  },
};

export function getTranslations(lang: SupportedLanguage): WalletTranslations {
  return translations[lang];
}
