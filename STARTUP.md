# DIDWORK — Complete Startup Guide

This guide explains how to start every part of the **DIDWORK** project from scratch: database, optional Indy ledger, identity service, FastAPI backend, web portals, offline verifier, and the Android mobile wallet.

---

## 0. Prerequisites

- **Python 3.12+** (already configured in `backend/.venv`)
- **Node.js 20+** (installed via `nvm` at `~/.nvm/versions/node/v20.20.0/bin`)
- **Docker & Docker Compose** (optional, for PostgreSQL/Redis and VON Indy Network)
- **Android Studio / `adb`** (only required if building the Android `.apk`)

In any new terminal where `node` or `npm` is not found, add Node 20 to your `PATH`:

```bash
export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH"
```

---

## 1. Database Setup

### Option A — SQLite (Quickest, No Extra Setup)
The backend uses SQLite (`backend/didwork_dev.db`) by default. No extra service is needed.

### Option B — PostgreSQL + Redis (via Docker)
```bash
cd ~/Desktop/did_project
docker compose -f infrastructure/docker-compose.yml up -d postgres redis
```
Then update `backend/.env`:
```env
DATABASE_URL=postgresql+psycopg://didwork:didwork_dev_password@localhost:5432/didwork
```

---

## 2. Optional: Local Hyperledger Indy Network (VON Network)

Only needed if you want to register `did:indy` DIDs and AnonCreds schemas on a local Indy ledger. Clone `von-network` **outside** `did_project`:

```bash
cd ~
git clone https://github.com/bcgov/von-network.git
cd von-network
./manage build
./manage start
```

Once running (`http://localhost:9000`), download the genesis file into `did_project`:
```bash
curl -s http://localhost:9000/genesis > ~/Desktop/did_project/infrastructure/indy-network/genesis.txn
```

To stop VON Network later:
```bash
cd ~/von-network && ./manage down
```

---

## 3. Identity Service (Hyperledger Credo — Port `3100`)

Open **Terminal 1**:
```bash
export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH"
cd ~/Desktop/did_project/identity-service
cp -n .env.example .env
npm run dev
```
Check health: `http://localhost:3100/health`

---

## 4. Main Backend (FastAPI — Port `8000`)

Open **Terminal 2**:
```bash
cd ~/Desktop/did_project/backend
cp -n .env.example .env
.venv/bin/uvicorn app.main:app --reload --port 8000
```
Check:
- Health: `http://localhost:8000/health`
- Swagger API Docs: `http://localhost:8000/docs`

---

## 5. Web Portals (React + TypeScript)

Open three terminals:

- **Admin Portal (`http://localhost:5173`)**:
  ```bash
  export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH"
  cd ~/Desktop/did_project/frontend/admin-portal
  npm run dev
  ```
- **Issuer Portal (`http://localhost:5174`)**:
  ```bash
  export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH"
  cd ~/Desktop/did_project/frontend/issuer-portal
  npm run dev
  ```
- **Verifier Portal (`http://localhost:5175`)**:
  ```bash
  export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH"
  cd ~/Desktop/did_project/frontend/verifier-portal
  npm run dev
  ```

### First-Time Web Walkthrough
1. Open **Admin Portal** (`http://localhost:5173`) → **Bootstrap First Admin** → **Initialize Root Authority** → **Bootstrap 4 Default Schemas**.
2. Onboard/approve organisations (Tier 1 Welfare Board → Tier 2 NGO → Tier 3 Employer) and accredit Tier 1.
3. Open **Issuer Portal** (`http://localhost:5174`) → delegate accreditation to child tiers, register a Credential Definition, and issue Credential Offers.
4. Open **Verifier Portal** (`http://localhost:5175`) → **Load Default Policies** → generate a Proof Request and verify presentations.

---

## 6. Mobile App (Bifold Android Wallet)

### Option A — Connect a Real Android Phone via USB (Recommended in VirtualBox)
1. On your Android phone: **Settings → About phone** → tap **Build number 7 times** to enable Developer Options.
2. Go to **Settings → System → Developer options** → turn ON **USB debugging**.
3. Plug the phone into your PC via USB.
4. In VirtualBox menu: **Devices → USB →** select your phone.
5. Tap **Allow** on the phone's *"Allow USB debugging?"* popup.
6. Verify in terminal (install `adb` first if needed: `sudo apt update && sudo apt install -y adb`):
   ```bash
   adb devices
   ```
   Confirm your device shows `device` (not `unauthorized`).

### Option B — Use Android Studio Emulator
1. Open **Android Studio → More Actions → Virtual Device Manager → Create Device**.
2. Click **▶ (Play)** to boot the emulator, then confirm `adb devices` lists `emulator-5554    device`.

### Build & Run the Android App
```bash
export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH"
export ANDROID_HOME=$HOME/Android/Sdk
export PATH=$PATH:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools

# 1. Build Bifold workspace packages from root
cd ~/Desktop/did_project/mobile/bifold-shell
yarn build

# 2. Build & launch Android app on your connected phone/emulator
cd ~/Desktop/did_project/mobile/bifold-shell/samples/app
yarn android
```

---

## 7. Run All Automated Tests

```bash
# Backend (FastAPI + SQLAlchemy + E2E Acceptance)
cd ~/Desktop/did_project/backend && .venv/bin/pytest -v

# Identity Service (Credo + Askar)
export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH"
cd ~/Desktop/did_project/identity-service && npm test

# Offline Verifier (QR-Frame Transport + Local Verification + Status Lists)
cd ~/Desktop/did_project/offline-verifier && npm test

# Mobile Wallet Core (i18n + Selective Disclosure + PIN)
cd ~/Desktop/did_project/mobile/bifold-wallet && npm test
```



export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH"
export ANDROID_HOME=$HOME/Android/Sdk
export PATH=$PATH:$ANDROID_HOME/platform-tools

adb reverse tcp:8081 tcp:8081
cd ~/Desktop/did_project/mobile/bifold-shell/samples/app
yarn start

To let the phone reach your local Backend (8000) and Identity Service (3100) over USB:
adb reverse tcp:8000 tcp:8000
adb reverse tcp:3100 tcp:3100