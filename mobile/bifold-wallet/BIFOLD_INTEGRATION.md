# DIDWORK Bifold Wallet Integration Notes

This module customises the OpenWallet Foundation **Bifold Wallet** for DIDWORK's informal-worker requirements:

1. **Theme & Accessibility** (`src/theme/didworkTheme.ts`): High-contrast badges, 48dp+ touch targets, icon-first navigation, and spoken-guidance hooks.
2. **Localisation** (`src/i18n/translations.ts`): Full English (`en`), Hindi (`hi`), and Marathi (`mr`) UI strings.
3. **Onboarding, Dashboard & Consent** (`src/screens/`): Language selection, 6-digit PIN + biometric unlock, credential counts by category, and verifier consent preview showing exact disclosed attributes & predicate results.
4. **Native Development Build Requirement**:
   - Do **not** use Expo Go; native JSI bindings (`@openwallet-foundation/askar-react-native`, `@hyperledger/anoncreds-react-native`, `@hyperledger/indy-vdr-react-native`) require a React Native Android/iOS development build.
   - Start with Android (`npx react-native run-android`) after linking the native Bifold shell.
