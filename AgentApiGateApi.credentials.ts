import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class AgentApiGateApi implements ICredentialType {
	name = 'agentApiGateApi';

	displayName = 'AgentAPIGate API';

	documentationUrl = 'https://agentapigate.ai/docs';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: {
				password: true,
			},
			default: '',
			required: true,
			placeholder: 'aag_live_...',
			description:
				'Prepaid Master API Key (aag_live_*) or scoped Agent Sub-Key (aag_agent_*) from https://agentapigate.ai',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.agentapigate.ai',
			required: true,
			description: 'AgentAPIGate API Gateway base URL',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
				'X-Client-Source': 'n8n-verified-node',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl || "https://api.agentapigate.ai"}}',
			url: '/v1/balance',
			method: 'GET',
		},
	};
}
