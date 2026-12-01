import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

interface PredictionContractSummary {
	venue: 'polymarket' | 'kalshi';
	id: string;
	title: string;
	yesPrice: number | null;
	volumeUsd: number | null;
	url: string | null;
}

function extractContracts(
	venue: 'polymarket' | 'kalshi',
	payload: IDataObject,
): PredictionContractSummary[] {
	const data = (payload.data as IDataObject | undefined) ?? payload;
	const rawList =
		(Array.isArray(data.items) && data.items) ||
		(Array.isArray(data.markets) && data.markets) ||
		(Array.isArray(data.results) && data.results) ||
		[];
	const results: PredictionContractSummary[] = [];
	for (const entry of rawList) {
		if (!entry || typeof entry !== 'object') continue;
		const row = entry as IDataObject;
		const title = String(
			row.question ?? row.title ?? row.subtitle ?? row.event_title ?? row.ticker ?? '',
		).trim();
		if (!title) continue;
		const rawYes =
			row.yes_price ??
			row.yes_ask ??
			row.yesPrice ??
			row.implied_probability ??
			row.last_price ??
			null;
		let yesPrice: number | null = null;
		if (typeof rawYes === 'number' && Number.isFinite(rawYes)) {
			yesPrice = rawYes > 1 ? Number((rawYes / 100).toFixed(4)) : Number(rawYes.toFixed(4));
		} else if (typeof rawYes === 'string' && rawYes.trim() !== '') {
			const parsed = Number(rawYes);
			if (Number.isFinite(parsed)) {
				yesPrice = parsed > 1 ? Number((parsed / 100).toFixed(4)) : Number(parsed.toFixed(4));
			}
		}
		const rawVol = row.volume_usd ?? row.volume ?? row.volume24hr ?? null;
		const volumeUsd =
			typeof rawVol === 'number' && Number.isFinite(rawVol)
				? rawVol
				: typeof rawVol === 'string' && Number.isFinite(Number(rawVol))
					? Number(rawVol)
					: null;
		results.push({
			venue,
			id: String(row.id ?? row.ticker ?? row.slug ?? title),
			title,
			yesPrice,
			volumeUsd,
			url: typeof row.url === 'string' ? row.url : null,
		});
	}
	return results;
}

function tokenizeTitle(text: string): Set<string> {
	const stopWords = new Set([
		'will',
		'the',
		'be',
		'in',
		'of',
		'to',
		'by',
		'on',
		'for',
		'at',
		'before',
		'after',
		'or',
		'and',
		'a',
		'an',
	]);
	const words = text
		.toLowerCase()
		.replace(/[^a-z0-9\s]/g, ' ')
		.split(/\s+/)
		.filter((w) => w.length >= 2 && !stopWords.has(w));
	return new Set(words);
}

function computeCrossVenueSpreads(
	polymarketItems: PredictionContractSummary[],
	kalshiItems: PredictionContractSummary[],
): IDataObject[] {
	const spreads: IDataObject[] = [];
	for (const pm of polymarketItems) {
		const pmTokens = tokenizeTitle(pm.title);
		if (pmTokens.size === 0) continue;
		for (const kl of kalshiItems) {
			const klTokens = tokenizeTitle(kl.title);
			if (klTokens.size === 0) continue;
			let overlap = 0;
			for (const tok of pmTokens) {
				if (klTokens.has(tok)) overlap += 1;
			}
			const unionSize = new Set([...pmTokens, ...klTokens]).size;
			const similarity = unionSize > 0 ? overlap / unionSize : 0;
			if (overlap >= 2 && similarity >= 0.25) {
				const spreadAbs =
					pm.yesPrice !== null && kl.yesPrice !== null
						? Number(Math.abs(pm.yesPrice - kl.yesPrice).toFixed(4))
						: null;
				spreads.push({
					polymarketId: pm.id,
					polymarketTitle: pm.title,
					polymarketYesPrice: pm.yesPrice,
					kalshiTicker: kl.id,
					kalshiTitle: kl.title,
					kalshiYesPrice: kl.yesPrice,
					impliedSpread: spreadAbs,
					tokenSimilarity: Number(similarity.toFixed(3)),
				});
			}
		}
	}
	spreads.sort((a, b) => Number(b.impliedSpread ?? -1) - Number(a.impliedSpread ?? -1));
	return spreads.slice(0, 20);
}

export class AgentApiGate implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'AgentAPIGate',
		name: 'agentApiGate',
		icon: 'file:agentapigate.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Access 400+ normalized real-time web, social, B2B, jobs, SEC EDGAR, and prediction market APIs via AgentAPIGate',
		defaults: {
			name: 'AgentAPIGate',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [
			{
				name: 'agentApiGateApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Web & Search',
						value: 'webSearch',
						description: 'Real-time Google Web SERP, News, and clean Webpage-to-Markdown extraction',
					},
					{
						name: 'Social & Community',
						value: 'socialCommunity',
						description: 'Search Reddit discussions and fetch timestamped YouTube transcripts',
					},
					{
						name: 'Business & Finance',
						value: 'businessFinance',
						description:
							'Enrich companies, search ATS job openings, inspect SEC EDGAR filings, and compare prediction market odds',
					},
					{
						name: 'Account',
						value: 'account',
						description: 'Inspect prepaid USD balance and sub-key rate limits ($0.00)',
					},
					{
						name: 'Custom Endpoint',
						value: 'customEndpoint',
						description: 'Execute any of the 400+ AgentAPIGate catalog capabilities by ID or path',
					},
				],
				default: 'webSearch',
			},

			// ------------------------------------------------------------------
			// Operations: Web & Search
			// ------------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['webSearch'],
					},
				},
				options: [
					{
						name: 'Extract Webpage Markdown',
						value: 'extractWebpageMarkdown',
						description: 'Convert any public URL or PDF into clean LLM-ready Markdown',
						action: 'Extract webpage markdown',
					},
					{
						name: 'Search News',
						value: 'searchNews',
						description: 'Search real-time Google News articles and publishers',
						action: 'Search news articles',
					},
					{
						name: 'Search Web',
						value: 'searchWeb',
						description: 'Search live Google Web SERP results',
						action: 'Search the live web',
					},
				],
				default: 'searchWeb',
			},

			// ------------------------------------------------------------------
			// Operations: Social & Community
			// ------------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['socialCommunity'],
					},
				},
				options: [
					{
						name: 'Get YouTube Transcript',
						value: 'getYoutubeTranscript',
						description: 'Fetch full timestamped captions for a YouTube video ID or URL',
						action: 'Get YouTube video transcript',
					},
					{
						name: 'Search Reddit Posts',
						value: 'searchRedditPosts',
						description: 'Search global Reddit threads by keyword and sort mode',
						action: 'Search Reddit posts',
					},
				],
				default: 'searchRedditPosts',
			},

			// ------------------------------------------------------------------
			// Operations: Business & Finance
			// ------------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['businessFinance'],
					},
				},
				options: [
					{
						name: 'Enrich Company Profile',
						value: 'enrichCompanyProfile',
						description: 'Enrich company venture profile, contacts, and tech stack by domain',
						action: 'Enrich company profile',
					},
					{
						name: 'Get Prediction Market Arbitrage',
						value: 'getPredictionMarketArbitrage',
						description:
							'Fetch Polymarket and Kalshi event contracts and compare cross-venue implied odds',
						action: 'Get prediction market arbitrage',
					},
					{
						name: 'Search Job Postings',
						value: 'searchJobPostings',
						description: 'Search live global ATS job postings by role, skill, or keyword',
						action: 'Search job postings',
					},
					{
						name: 'Search SEC Filings',
						value: 'searchSecFilings',
						description: 'Retrieve SEC EDGAR filings (10-K, 10-Q, 8-K, Form 4) by ticker or CIK',
						action: 'Search SEC filings',
					},
				],
				default: 'enrichCompanyProfile',
			},

			// ------------------------------------------------------------------
			// Operations: Account
			// ------------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['account'],
					},
				},
				options: [
					{
						name: 'Get Balance',
						value: 'getBalance',
						description: 'Check prepaid USD credit balance and key status ($0.00 cost)',
						action: 'Get account balance',
					},
				],
				default: 'getBalance',
			},

			// ------------------------------------------------------------------
			// Operations: Custom Endpoint
			// ------------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['customEndpoint'],
					},
				},
				options: [
					{
						name: 'Invoke Capability',
						value: 'invokeCapability',
						description: 'Call any catalog capability ID via POST /v1/invoke',
						action: 'Invoke catalog capability',
					},
				],
				default: 'invokeCapability',
			},

			// ------------------------------------------------------------------
			// Parameters: Web & Search -> Search Web / Search News
			// ------------------------------------------------------------------
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'Model Context Protocol AI agents',
				description: 'Search query string',
				displayOptions: {
					show: {
						resource: ['webSearch'],
						operation: ['searchWeb', 'searchNews'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: {
					minValue: 1,
					maxValue: 50,
				},
				default: 10,
				description: 'Max number of results to return',
				displayOptions: {
					show: {
						resource: ['webSearch'],
						operation: ['searchWeb', 'searchNews'],
					},
				},
			},
			{
				displayName: 'Country Code (GL)',
				name: 'gl',
				type: 'string',
				default: 'us',
				description: 'Two-letter country code (e.g. us, gb, de, jp)',
				displayOptions: {
					show: {
						resource: ['webSearch'],
						operation: ['searchWeb', 'searchNews'],
					},
				},
			},
			{
				displayName: 'Language Code (HL)',
				name: 'hl',
				type: 'string',
				default: 'en',
				description: 'Language code (e.g. en, en-US, es, de)',
				displayOptions: {
					show: {
						resource: ['webSearch'],
						operation: ['searchWeb', 'searchNews'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Parameters: Web & Search -> Extract Webpage Markdown
			// ------------------------------------------------------------------
			{
				displayName: 'URL',
				name: 'url',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'https://modelcontextprotocol.io/introduction',
				description: 'Public webpage or PDF URL to convert into clean Markdown',
				displayOptions: {
					show: {
						resource: ['webSearch'],
						operation: ['extractWebpageMarkdown'],
					},
				},
			},
			{
				displayName: 'Include Outbound Links',
				name: 'includeLinks',
				type: 'boolean',
				default: true,
				description: 'Whether to include extracted outbound links in the response',
				displayOptions: {
					show: {
						resource: ['webSearch'],
						operation: ['extractWebpageMarkdown'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Parameters: Social & Community -> Search Reddit Posts
			// ------------------------------------------------------------------
			{
				displayName: 'Query',
				name: 'redditQuery',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'n8n ai agent workflow',
				description: 'Keyword query to search across Reddit posts',
				displayOptions: {
					show: {
						resource: ['socialCommunity'],
						operation: ['searchRedditPosts'],
					},
				},
			},
			{
				displayName: 'Sort',
				name: 'redditSort',
				type: 'options',
				options: [
					{ name: 'Relevance', value: 'relevance' },
					{ name: 'New', value: 'new' },
					{ name: 'Top', value: 'top' },
				],
				default: 'relevance',
				description: 'Sort order for matching Reddit posts',
				displayOptions: {
					show: {
						resource: ['socialCommunity'],
						operation: ['searchRedditPosts'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'redditLimit',
				type: 'number',
				typeOptions: {
					minValue: 1,
					maxValue: 50,
				},
				default: 10,
				description: 'Max number of Reddit posts to return',
				displayOptions: {
					show: {
						resource: ['socialCommunity'],
						operation: ['searchRedditPosts'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Parameters: Social & Community -> Get YouTube Transcript
			// ------------------------------------------------------------------
			{
				displayName: 'Video ID or URL',
				name: 'videoId',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'aircAruvnKk',
				description: '11-character YouTube video ID or full YouTube watch/share URL',
				displayOptions: {
					show: {
						resource: ['socialCommunity'],
						operation: ['getYoutubeTranscript'],
					},
				},
			},
			{
				displayName: 'Language',
				name: 'transcriptLang',
				type: 'string',
				default: 'en',
				description: 'Preferred caption language prefix (e.g. en, es, de, ja)',
				displayOptions: {
					show: {
						resource: ['socialCommunity'],
						operation: ['getYoutubeTranscript'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Parameters: Business & Finance -> Enrich Company Profile
			// ------------------------------------------------------------------
			{
				displayName: 'Company Domain',
				name: 'domain',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'stripe.com',
				description: 'Corporate root domain or homepage URL (e.g. stripe.com, linear.app)',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['enrichCompanyProfile'],
					},
				},
			},
			{
				displayName: 'Enrichment Source',
				name: 'enrichmentSource',
				type: 'options',
				options: [
					{
						name: 'Crunchbase Venture Profile by Domain',
						value: 'crunchbaseDomain',
						description: 'Funding, headcount, founders, and category profile',
					},
					{
						name: 'Website Contacts & Tech Stack',
						value: 'contactsAndTech',
						description: 'Verified social links, contact emails, and detected web stack',
					},
				],
				default: 'crunchbaseDomain',
				description: 'Choose which enrichment dataset to query for the domain',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['enrichCompanyProfile'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Parameters: Business & Finance -> Search Job Postings
			// ------------------------------------------------------------------
			{
				displayName: 'Job Query',
				name: 'jobQuery',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'staff machine learning engineer',
				description: 'Role, skill, or technology keyword across global ATS job boards',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['searchJobPostings'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'jobLimit',
				type: 'number',
				typeOptions: {
					minValue: 1,
					maxValue: 50,
				},
				default: 15,
				description: 'Max number of job postings to return',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['searchJobPostings'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Parameters: Business & Finance -> Search SEC Filings
			// ------------------------------------------------------------------
			{
				displayName: 'Ticker or CIK',
				name: 'ticker',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'NVDA',
				description: 'US public stock ticker (e.g. NVDA, AAPL, MSFT) or 10-digit CIK',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['searchSecFilings'],
					},
				},
			},
			{
				displayName: 'Form Filter',
				name: 'formFilter',
				type: 'string',
				default: '',
				placeholder: '10-K',
				description: 'Optional SEC form filter (e.g. 10-K, 10-Q, 8-K, 4)',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['searchSecFilings'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'secLimit',
				type: 'number',
				typeOptions: {
					minValue: 1,
					maxValue: 50,
				},
				default: 10,
				description: 'Max number of SEC filings to return',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['searchSecFilings'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Parameters: Business & Finance -> Get Prediction Market Arbitrage
			// ------------------------------------------------------------------
			{
				displayName: 'Topic Keyword',
				name: 'predictionQuery',
				type: 'string',
				default: 'Fed',
				placeholder: 'Fed',
				description:
					'Keyword filter across Polymarket and Kalshi active event contracts (e.g. Fed, CPI, Bitcoin, AI)',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['getPredictionMarketArbitrage'],
					},
				},
			},
			{
				displayName: 'Contracts Per Venue',
				name: 'predictionLimit',
				type: 'number',
				typeOptions: {
					minValue: 1,
					maxValue: 50,
				},
				default: 15,
				description: 'Max active contracts to inspect per prediction market venue',
				displayOptions: {
					show: {
						resource: ['businessFinance'],
						operation: ['getPredictionMarketArbitrage'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Parameters: Custom Endpoint -> Invoke Capability
			// ------------------------------------------------------------------
			{
				displayName: 'Capability ID',
				name: 'capabilityId',
				type: 'string',
				required: true,
				default: 'search.google.web',
				placeholder: 'x.tweet.search',
				description: 'Canonical AgentAPIGate capability ID from GET /v1/catalog',
				displayOptions: {
					show: {
						resource: ['customEndpoint'],
						operation: ['invokeCapability'],
					},
				},
			},
			{
				displayName: 'Parameters (JSON)',
				name: 'customParamsJson',
				type: 'json',
				default: '{"q":"AI agents","limit":5}',
				description: 'JSON object of parameters passed to the selected capability',
				displayOptions: {
					show: {
						resource: ['customEndpoint'],
						operation: ['invokeCapability'],
					},
				},
			},

			// ------------------------------------------------------------------
			// Shared Output Format Option (non-Account operations)
			// ------------------------------------------------------------------
			{
				displayName: 'Response Format',
				name: 'responseFormat',
				type: 'options',
				options: [
					{
						name: 'Compact JSON (-75% Tokens)',
						value: 'compact',
					},
					{
						name: 'Canonical JSON',
						value: 'json',
					},
					{
						name: 'LLM Markdown (-85% Tokens)',
						value: 'md',
					},
				],
				default: 'compact',
				description: 'Token-optimized output format returned by AgentAPIGate',
				displayOptions: {
					hide: {
						resource: ['account'],
					},
				},
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const credentials = await this.getCredentials('agentApiGateApi');
		const baseUrl = String(credentials.baseUrl || 'https://api.agentapigate.ai').replace(/\/+$/, '');

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const format =
					resource === 'account'
						? 'json'
						: (this.getNodeParameter('responseFormat', i, 'compact') as string);

				let responsePayload: IDataObject;

				if (resource === 'account' && operation === 'getBalance') {
					const options: IHttpRequestOptions = {
						method: 'GET',
						baseURL: baseUrl,
						url: '/v1/balance',
						headers: {
							Accept: 'application/json',
							'X-Client-Source': 'n8n-verified-node',
						},
						json: true,
					};
					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						options,
					)) as IDataObject;
				} else if (resource === 'webSearch' && operation === 'searchWeb') {
					const q = this.getNodeParameter('query', i) as string;
					const limit = this.getNodeParameter('limit', i, 10) as number;
					const gl = this.getNodeParameter('gl', i, 'us') as string;
					const hl = this.getNodeParameter('hl', i, 'en') as string;
					const qs: IDataObject = { q, limit, format };
					if (gl) qs.gl = gl;
					if (hl) qs.hl = hl;

					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/search/google/web',
							qs,
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else if (resource === 'webSearch' && operation === 'extractWebpageMarkdown') {
					const url = this.getNodeParameter('url', i) as string;
					const includeLinks = this.getNodeParameter('includeLinks', i, true) as boolean;
					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/web/extract/markdown',
							qs: {
								url,
								include_links: includeLinks,
								format,
							},
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else if (resource === 'webSearch' && operation === 'searchNews') {
					const q = this.getNodeParameter('query', i) as string;
					const limit = this.getNodeParameter('limit', i, 10) as number;
					const gl = this.getNodeParameter('gl', i, 'us') as string;
					const hl = this.getNodeParameter('hl', i, 'en') as string;
					const qs: IDataObject = { q, limit, format };
					if (gl) qs.gl = gl.toUpperCase();
					if (hl) qs.hl = hl;

					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/search/google/news',
							qs,
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else if (resource === 'socialCommunity' && operation === 'searchRedditPosts') {
					const query = this.getNodeParameter('redditQuery', i) as string;
					const sort = this.getNodeParameter('redditSort', i, 'relevance') as string;
					const limit = this.getNodeParameter('redditLimit', i, 10) as number;
					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/reddit/search/posts',
							qs: { query, sort, limit, format },
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else if (resource === 'socialCommunity' && operation === 'getYoutubeTranscript') {
					const videoId = this.getNodeParameter('videoId', i) as string;
					const lang = this.getNodeParameter('transcriptLang', i, 'en') as string;
					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/youtube/video/transcript',
							qs: { video_id: videoId, lang, format },
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else if (resource === 'businessFinance' && operation === 'enrichCompanyProfile') {
					const domain = this.getNodeParameter('domain', i) as string;
					const enrichmentSource = this.getNodeParameter(
						'enrichmentSource',
						i,
						'crunchbaseDomain',
					) as string;
					const targetPath =
						enrichmentSource === 'contactsAndTech'
							? '/v1/b2b/website/contacts_and_tech'
							: '/v1/b2b/crunchbase/company_by_domain';
					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'GET',
							baseURL: baseUrl,
							url: targetPath,
							qs: { domain, format },
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else if (resource === 'businessFinance' && operation === 'searchJobPostings') {
					const query = this.getNodeParameter('jobQuery', i) as string;
					const limit = this.getNodeParameter('jobLimit', i, 15) as number;
					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/jobs/ats/search',
							qs: { query, limit, format },
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else if (resource === 'businessFinance' && operation === 'searchSecFilings') {
					const ticker = this.getNodeParameter('ticker', i) as string;
					const formFilter = this.getNodeParameter('formFilter', i, '') as string;
					const limit = this.getNodeParameter('secLimit', i, 10) as number;
					const qs: IDataObject = { ticker, limit, format };
					if (formFilter.trim() !== '') {
						qs.form_filter = formFilter.trim();
					}
					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/sec/company/filings',
							qs,
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else if (resource === 'businessFinance' && operation === 'getPredictionMarketArbitrage') {
					const query = this.getNodeParameter('predictionQuery', i, 'Fed') as string;
					const limit = this.getNodeParameter('predictionLimit', i, 15) as number;
					const commonQs: IDataObject = { limit, format: 'json' };
					if (query.trim() !== '') {
						commonQs.query = query.trim();
					}

					const [polymarketRes, kalshiRes] = (await Promise.all([
						this.helpers.httpRequestWithAuthentication.call(this, 'agentApiGateApi', {
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/prediction/polymarket/markets',
							qs: commonQs,
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						}),
						this.helpers.httpRequestWithAuthentication.call(this, 'agentApiGateApi', {
							method: 'GET',
							baseURL: baseUrl,
							url: '/v1/prediction/kalshi/markets',
							qs: { ...commonQs, status: 'open' },
							headers: {
								Accept: 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						}),
					])) as [IDataObject, IDataObject];

					const polymarketContracts = extractContracts('polymarket', polymarketRes);
					const kalshiContracts = extractContracts('kalshi', kalshiRes);
					const arbitrageCandidates = computeCrossVenueSpreads(
						polymarketContracts,
						kalshiContracts,
					);

					responsePayload = {
						ok: true,
						query,
						arbitrageCandidates,
						polymarketCount: polymarketContracts.length,
						kalshiCount: kalshiContracts.length,
						polymarket: polymarketRes,
						kalshi: kalshiRes,
					};
				} else if (resource === 'customEndpoint' && operation === 'invokeCapability') {
					const capabilityId = this.getNodeParameter('capabilityId', i) as string;
					const rawJson = this.getNodeParameter('customParamsJson', i, '{}');
					let parsedParams: IDataObject = {};
					if (typeof rawJson === 'string') {
						try {
							parsedParams = JSON.parse(rawJson) as IDataObject;
						} catch {
							throw new NodeOperationError(
								this.getNode(),
								'Parameters (JSON) must be a valid JSON object',
								{ itemIndex: i },
							);
						}
					} else if (rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)) {
						parsedParams = rawJson as IDataObject;
					}

					responsePayload = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'agentApiGateApi',
						{
							method: 'POST',
							baseURL: baseUrl,
							url: '/v1/invoke',
							body: {
								capability: capabilityId,
								params: parsedParams,
								format,
							},
							headers: {
								Accept: 'application/json',
								'Content-Type': 'application/json',
								'X-Client-Source': 'n8n-verified-node',
							},
							json: true,
						},
					)) as IDataObject;
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Unsupported operation "${operation}" for resource "${resource}"`,
						{ itemIndex: i },
					);
				}

				returnData.push({
					json: responsePayload,
					pairedItem: { item: i },
				});
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							ok: false,
							error: error instanceof Error ? error.message : String(error),
						},
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeOperationError || error instanceof NodeApiError) {
					throw error;
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
