# n8n-nodes-agentapigate

![n8n Community Node](https://img.shields.io/badge/n8n-Verified--Ready%20Node-FF5B1F)
![Zero Runtime Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)

Official [AgentAPIGate](https://agentapigate.ai) community node for [n8n](https://n8n.io), built with **zero runtime dependencies** for both **n8n Cloud** and self-hosted deployments. Also supports **`usableAsTool: true`** so n8n **AI Agent** workflows can attach AgentAPIGate directly as an autonomous data tool.

AgentAPIGate unifies **400+ normalized real-time APIs** under one non-expiring USD balance (`$0.00` charged on empty results or upstream 4xx/5xx errors) and compresses output by **60%–88%** in `compact` or `md` mode.

## Installation

Follow the [n8n community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/):

1. Go to **Settings > Community Nodes** in n8n.
2. Select **Install** and enter `n8n-nodes-agentapigate`.
3. Configure your **AgentAPIGate API** credential using a prepaid key (`aag_live_...`) or scoped sub-key (`aag_agent_...`) from [agentapigate.ai](https://agentapigate.ai).

## Resources & Operations

### Web & Search
- **Search Web** (`GET /v1/search/google/web`) — Real-time Google Web SERP search with country/language targeting.
- **Extract Webpage Markdown** (`GET /v1/web/extract/markdown`) — Convert any public URL or PDF into clean LLM-ready Markdown.
- **Search News** (`GET /v1/search/google/news`) — Real-time Google News search across global publishers.

### Social & Community
- **Search Reddit Posts** (`GET /v1/reddit/search/posts`) — Search Reddit discussions by keyword and sort mode (`relevance`, `new`, `top`).
- **Get YouTube Transcript** (`GET /v1/youtube/video/transcript`) — Fetch full timestamped captions for a YouTube video ID or URL.

### Business & Finance
- **Enrich Company Profile** (`GET /v1/b2b/crunchbase/company_by_domain` / `/v1/b2b/website/contacts_and_tech`) — Enrich corporate venture profile, social links, contacts, and detected tech stack by domain.
- **Search Job Postings** (`GET /v1/jobs/ats/search`) — Search live ATS job postings across global tech employers.
- **Search SEC Filings** (`GET /v1/sec/company/filings`) — Retrieve SEC EDGAR 10-K, 10-Q, 8-K, and Form 4 filings by stock ticker or CIK.
- **Get Prediction Market Arbitrage** (`GET /v1/prediction/polymarket/markets` + `/v1/prediction/kalshi/markets`) — Fetch active Polymarket and CFTC-regulated Kalshi contracts and compute cross-venue implied probability spreads.

### Account
- **Get Balance** (`GET /v1/balance`) — Inspect prepaid USD balance and sub-key rate limits (`$0.00`).

### Custom Endpoint
- **Invoke Capability** (`POST /v1/invoke`) — Call any of the 400+ capabilities listed in `GET https://api.agentapigate.ai/v1/catalog`.

## Using as an n8n AI Agent Tool

Because `usableAsTool: true` is enabled on `AgentApiGate`, you can connect this node directly to the **Tools** port of an **n8n AI Agent** node and use `$fromAI(...)` expressions on parameters like `query`, `url`, `domain`, or `ticker`.

## Development

```bash
npm install
npm run build
npm test
npm pack --dry-run
```

## License

[MIT](LICENSE)
