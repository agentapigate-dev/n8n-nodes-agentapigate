import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { IDataObject, IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { AgentApiGateApi } from '../credentials/AgentApiGateApi.credentials';
import { AgentApiGate } from '../nodes/AgentApiGate/AgentApiGate.node';

interface RecordedCall {
	credentialType: string;
	options: IHttpRequestOptions;
}

function createMockExecuteContext(
	params: Record<string, unknown>,
	responder?: (options: IHttpRequestOptions) => unknown,
): { ctx: IExecuteFunctions; calls: RecordedCall[] } {
	const calls: RecordedCall[] = [];
	const ctx = {
		getInputData: () => [{ json: {} }],
		getCredentials: async () => ({
			apiKey: 'aag_live_test_key',
			baseUrl: 'https://api.agentapigate.ai',
		}),
		getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		getNode: () => ({
			id: 'node-1',
			name: 'AgentAPIGate',
			type: 'n8n-nodes-agentapigate.agentApiGate',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		continueOnFail: () => false,
		helpers: {
			httpRequestWithAuthentication: async function (
				credentialType: string,
				options: IHttpRequestOptions,
			) {
				calls.push({ credentialType, options });
				if (responder) {
					return responder(options);
				}
				return { ok: true, data: { items: [] } };
			},
		},
	} as unknown as IExecuteFunctions;
	return { ctx, calls };
}

test('package.json has zero runtime dependencies for n8n Cloud Verified Node compliance', () => {
	const pkgPath = path.resolve(__dirname, '..', '..', 'package.json');
	const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
	assert.equal(pkg.dependencies, undefined);
	assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.includes('n8n-community-node-package'));
	const peerDeps = pkg.peerDependencies as Record<string, string>;
	assert.equal(peerDeps['n8n-workflow'], '*');
});

test('AgentApiGateApi credentials set Bearer auth, X-Client-Source, and /v1/balance test', () => {
	const cred = new AgentApiGateApi();
	assert.equal(cred.name, 'agentApiGateApi');
	const headers = cred.authenticate.properties.headers as Record<string, string>;
	assert.equal(headers.Authorization, '=Bearer {{$credentials.apiKey}}');
	assert.equal(headers['X-Client-Source'], 'n8n-verified-node');
	assert.equal(cred.test.request.url, '/v1/balance');
	assert.equal(cred.test.request.method, 'GET');
});

test('AgentApiGate node enables usableAsTool and exposes all required resources', () => {
	const node = new AgentApiGate();
	assert.equal(node.description.usableAsTool, true);
	assert.equal(node.description.icon, 'file:agentapigate.svg');
	const resourceProp = node.description.properties.find((p) => p.name === 'resource');
	assert.ok(resourceProp && Array.isArray(resourceProp.options));
	const values = resourceProp.options.map((o) => (o as { value: string }).value);
	assert.deepEqual(values, [
		'webSearch',
		'socialCommunity',
		'businessFinance',
		'account',
		'customEndpoint',
	]);
});

test('executes Web & Search, Social, Business, and Account operations with X-Client-Source header', async () => {
	const node = new AgentApiGate();

	// 1. Search Web
	{
		const { ctx, calls } = createMockExecuteContext({
			resource: 'webSearch',
			operation: 'searchWeb',
			query: 'MCP servers',
			limit: 5,
			gl: 'us',
			hl: 'en',
			responseFormat: 'compact',
		});
		const out = await node.execute.call(ctx);
		assert.equal(out[0].length, 1);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].credentialType, 'agentApiGateApi');
		assert.equal(calls[0].options.url, '/v1/search/google/web');
		assert.equal((calls[0].options.qs as IDataObject).q, 'MCP servers');
		assert.equal((calls[0].options.headers as IDataObject)['X-Client-Source'], 'n8n-verified-node');
	}

	// 2. Extract Webpage Markdown
	{
		const { ctx, calls } = createMockExecuteContext({
			resource: 'webSearch',
			operation: 'extractWebpageMarkdown',
			url: 'https://agentapigate.ai/docs',
			includeLinks: true,
			responseFormat: 'md',
		});
		await node.execute.call(ctx);
		assert.equal(calls[0].options.url, '/v1/web/extract/markdown');
		assert.equal((calls[0].options.qs as IDataObject).url, 'https://agentapigate.ai/docs');
		assert.equal((calls[0].options.qs as IDataObject).format, 'md');
	}

	// 3. Search Reddit Posts & YouTube Transcript
	{
		const { ctx, calls } = createMockExecuteContext({
			resource: 'socialCommunity',
			operation: 'searchRedditPosts',
			redditQuery: 'ai agents',
			redditSort: 'top',
			redditLimit: 8,
			responseFormat: 'compact',
		});
		await node.execute.call(ctx);
		assert.equal(calls[0].options.url, '/v1/reddit/search/posts');
		assert.equal((calls[0].options.qs as IDataObject).query, 'ai agents');
	}

	{
		const { ctx, calls } = createMockExecuteContext({
			resource: 'socialCommunity',
			operation: 'getYoutubeTranscript',
			videoId: 'aircAruvnKk',
			transcriptLang: 'en',
			responseFormat: 'compact',
		});
		await node.execute.call(ctx);
		assert.equal(calls[0].options.url, '/v1/youtube/video/transcript');
		assert.equal((calls[0].options.qs as IDataObject).video_id, 'aircAruvnKk');
	}

	// 4. Enrich Company, Search Jobs, Search SEC Filings, Get Balance
	{
		const { ctx, calls } = createMockExecuteContext({
			resource: 'businessFinance',
			operation: 'enrichCompanyProfile',
			domain: 'stripe.com',
			enrichmentSource: 'crunchbaseDomain',
			responseFormat: 'compact',
		});
		await node.execute.call(ctx);
		assert.equal(calls[0].options.url, '/v1/b2b/crunchbase/company_by_domain');
		assert.equal((calls[0].options.qs as IDataObject).domain, 'stripe.com');
	}

	{
		const { ctx, calls } = createMockExecuteContext({
			resource: 'businessFinance',
			operation: 'searchSecFilings',
			ticker: 'NVDA',
			formFilter: '10-K',
			secLimit: 5,
			responseFormat: 'compact',
		});
		await node.execute.call(ctx);
		assert.equal(calls[0].options.url, '/v1/sec/company/filings');
		assert.equal((calls[0].options.qs as IDataObject).ticker, 'NVDA');
		assert.equal((calls[0].options.qs as IDataObject).form_filter, '10-K');
	}

	{
		const { ctx, calls } = createMockExecuteContext({
			resource: 'account',
			operation: 'getBalance',
		});
		await node.execute.call(ctx);
		assert.equal(calls[0].options.url, '/v1/balance');
		assert.equal((calls[0].options.headers as IDataObject)['X-Client-Source'], 'n8n-verified-node');
	}
});

test('computes cross-venue Polymarket vs Kalshi arbitrage spreads', async () => {
	const node = new AgentApiGate();
	const { ctx, calls } = createMockExecuteContext(
		{
			resource: 'businessFinance',
			operation: 'getPredictionMarketArbitrage',
			predictionQuery: 'Fed rate cut December',
			predictionLimit: 10,
		},
		(options) => {
			if (options.url === '/v1/prediction/polymarket/markets') {
				return {
					ok: true,
					data: {
						items: [
							{
								id: 'pm-fed-dec',
								question: 'Will the Fed cut interest rates in December?',
								yes_price: 0.64,
							},
						],
					},
				};
			}
			return {
				ok: true,
				data: {
					items: [
						{
							ticker: 'KXFED-DEC',
							title: 'Fed cut interest rates in December meeting',
							yes_price: 58,
						},
					],
				},
			};
		},
	);

	const out = await node.execute.call(ctx);
	assert.equal(calls.length, 2);
	const payload = out[0][0].json as IDataObject;
	const candidates = payload.arbitrageCandidates as IDataObject[];
	assert.equal(candidates.length, 1);
	assert.equal(candidates[0].impliedSpread, 0.06);
});
