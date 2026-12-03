f you clone your branch (didwork-platform) on a fresh machine, run these commands to install dependencies and start everything:

1. Clone Your Branch
bash
git clone -b didwork-platform <YOUR_REPO_URL> did_project
cd did_project

(Make sure Node 20 is in your PATH: export PATH="$HOME/.nvm/versions/node/v20.20.0/bin:$PATH")

2. Backend (FastAPI — Port 8000)
bash
cd ~/Desktop/did_project/backend   # or your cloned did_project/backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp -n .env.example .env
.venv/bin/uvicorn app.main:app --reload --port 8000
3. Identity Service (Credo — Port 3100)
bash
cd did_project/identity-service
npm install
cp -n .env.example .env
npm run dev
4. Web Portals (5173, 5174, 5175)

Run in 3 separate terminals:

bash
# Admin Portal (http://localhost:5173)
cd did_project/frontend/admin-portal && npm install && npm run dev
# Issuer Portal (http://localhost:5174)
cd did_project/frontend/issuer-portal && npm install && npm run dev
# Verifier Portal (http://localhost:5175)
cd did_project/frontend/verifier-portal && npm install && npm run dev
5. Offline Verifier & Mobile Wallet Core (Tests)
bash
cd did_project/offline-verifier && npm install && npm test
cd did_project/mobile/bifold-wallet && npm install && npm test
6. Optional: Android App Shell (Only if building the .apk on a new machine)
bash
cd did_project/mobile
git clone https://github.com/openwallet-foundation/bifold-wallet.git bifold-shell
cd bifold-shell
corepack enable && yarn install && yarn build
cd samples/app && yarn android
7. Optional: PostgreSQL / Redis / VON Indy Network
bash
# PostgreSQL & Redis
cd did_project
docker compose -f infrastructure/docker-compose.yml up -d postgres redis
# Local Indy Ledger (outside did_project)
cd ~ && git clone https://github.com/bcgov/von-network.git
cd von-network && ./manage build && ./manage start
curl -s http://localhost:9000/genesis > ~/Desktop/did_project/infrastructure/indy-network/genesis.txn