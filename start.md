1. VON Network (Hyperledger Indy Ledger — http://localhost:9000)
bash
cd /home/solo/von-network
./manage start

(After it starts, if you wiped VON volumes, refresh genesis.txn:)

bash
curl -s http://localhost:9000/genesis > /home/solo/Desktop/did_project/infrastructure/indy-network/genesis.txn
2. Database & Redis (PostgreSQL :5432, Redis :6379)
bash
docker start didwork-postgres didwork-redis

(If starting fresh from Docker Compose instead:)

bash
cd /home/solo/Desktop/did_project/infrastructure
docker compose up -d postgres redis
3. Credo Identity / Credentials Server (http://localhost:3100, DIDComm :3101)
bash
cd /home/solo/Desktop/did_project/identity-service
npm run build && npm start

(Or in dev watch mode: npm run dev)

4. FastAPI Backend Server (http://localhost:8000)
bash
cd /home/solo/Desktop/did_project/backend
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

(Optional: seed demo accounts/data if DB is empty:)

bash
cd /home/solo/Desktop/did_project/backend
.venv/bin/python seed_demo.py
5. All 3 Web Portals
Admin Portal (http://localhost:5173):
bash
cd /home/solo/Desktop/did_project/frontend/admin-portal
npm run dev -- --port 5173
Issuer Portal (http://localhost:5174):
bash
cd /home/solo/Desktop/did_project/frontend/issuer-portal
npm run dev -- --port 5174
Verifier Portal (http://localhost:5175):
bash
cd /home/solo/Desktop/did_project/frontend/verifier-portal
npm run dev -- --port 5175
6. Mobile Wallet (mobile/bifold-wallet)
Typecheck & unit tests:
bash
cd /home/solo/Desktop/did_project/mobile/bifold-wallet
npm run typecheck && npm test
Android Native Development Build (requires Android SDK + linked Bifold native shell; do not use Expo Go):
bash
cd /home/solo/Desktop/did_project/mobile/bifold-wallet
npx react-native run-android
To Shut Everything Down Later
bash
cd /home/solo/von-network && ./manage stop
docker stop didwork-postgres didwork-redis
# Plus Ctrl+C in the identity-service, backend, and 3 portal terminals