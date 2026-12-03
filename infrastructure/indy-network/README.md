# Local Hyperledger Indy Development Network (VON Network)

This directory documents how to run a local 4-node Hyperledger Indy development network using the official `bcgov/von-network` repository.

> **Important**: VON Network is for local development and testing only. Production deployments require independent validator nodes, consortium governance, key-management ceremonies, and RBFT network administration.

## Start Local Indy Network (Official Method)

`von-network` builds its `von-network-base` Docker image locally via its `./manage` script:

```bash
git clone https://github.com/bcgov/von-network.git /tmp/von-network
cd /tmp/von-network
./manage build
./manage start
```

Once running, the VON webserver exposes:
- Ledger browser: `http://localhost:9000`
- Genesis transactions: `http://localhost:9000/genesis`

Download `genesis.txn` for `identity-service`:
```bash
curl -s http://localhost:9000/genesis > /home/solo/Desktop/did_project/infrastructure/indy-network/genesis.txn
```

To stop VON Network later:
```bash
cd /tmp/von-network && ./manage down
```
