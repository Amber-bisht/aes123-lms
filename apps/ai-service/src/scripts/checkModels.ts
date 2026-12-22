import path from 'path';
import dotenv from 'dotenv';

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

interface ModelListResponse {
    data?: Array<{
        id: string;
        owned_by?: string;
        active?: boolean;
        context_window?: number;
    }>;
}

const extractRateLimitHeaders = (headers: Headers): Record<string, string> => {
    const out: Record<string, string> = {};
    headers.forEach((value, key) => {
        if (/rate|limit|remaining|reset|retry/i.test(key)) {
            out[key] = value;
        }
    });
    return out;
};

async function probeChatRateLimit(baseUrl: string, apiKey: string, model: string) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: 'Reply with OK' }],
            max_tokens: 128
        }),
        signal: AbortSignal.timeout(15_000)
    });

    const headers = extractRateLimitHeaders(res.headers);
    const bodyText = await res.text();
    return { status: res.status, headers, bodyText };
}

async function checkProvider(name: string, baseUrl: string, apiKey: string, preferredModel?: string) {
    console.log(`\n=== ${name} (${baseUrl}) ===`);
    if (!apiKey) {
        console.log('API key missing.');
        return null;
    }

    const res = await fetch(`${baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(15_000)
    });

    console.log(`GET /models -> HTTP ${res.status}`);
    const modelHeaders = extractRateLimitHeaders(res.headers);
    if (Object.keys(modelHeaders).length > 0) {
        console.log('Rate limit headers (/models):', modelHeaders);
    }

    if (!res.ok) {
        console.log('Error body:', await res.text());
        return null;
    }

    const json = (await res.json()) as ModelListResponse;
    const models = (json.data ?? []).sort((a, b) => a.id.localeCompare(b.id));
    console.log(`Total models: ${models.length}`);
    for (const m of models) {
        const meta = [
            m.owned_by ? `by=${m.owned_by}` : '',
            m.context_window ? `ctx=${m.context_window}` : '',
            m.active === false ? 'INACTIVE' : ''
        ]
            .filter(Boolean)
            .join(' ');
        console.log(`  - ${m.id}${meta ? ` (${meta})` : ''}`);
    }

    const probeModel =
        preferredModel ||
        models.find(m => /gpt-oss-120b|nemotron-3\.5-lightning|qwen/i.test(m.id) && !/embed|guard|whisper/i.test(m.id))
            ?.id;

    if (probeModel) {
        const probe = await probeChatRateLimit(baseUrl, apiKey, probeModel);
        console.log(`POST /chat/completions (${probeModel}) -> HTTP ${probe.status}`);
        if (Object.keys(probe.headers).length > 0) {
            console.log('Rate limit headers:', probe.headers);
        } else {
            console.log('Rate limit headers: (none returned by provider on this endpoint)');
        }
        if (probe.status >= 400) {
            console.log('Probe error:', probe.bodyText.slice(0, 300));
        }
    }

    return probeModel ?? null;
}

async function main() {
    const groqKeys = (process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY || '')
        .split(',')
        .map(k => k.trim())
        .filter(Boolean);

    if (groqKeys.length === 0) {
        console.log('\n=== Groq ===\nGROQ_API_KEY is missing.');
    } else {
        const groqProbeModel = await checkProvider('Groq (key #1)', 'https://api.groq.com/openai/v1', groqKeys[0]);
        for (let i = 1; i < groqKeys.length; i++) {
            const label = `Groq key #${i + 1} (...${groqKeys[i].slice(-6)})`;
            if (groqProbeModel) {
                const probe = await probeChatRateLimit('https://api.groq.com/openai/v1', groqKeys[i], groqProbeModel);
                console.log(`\n${label} (${groqProbeModel}) -> HTTP ${probe.status}`, probe.headers);
            }
        }
    }

    const nvidiaBase = (process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/+$/, '');
    const nvidiaKey = process.env.NVIDIA_API_KEY || '';
    await checkProvider(
        'NVIDIA NIM',
        nvidiaBase,
        nvidiaKey,
        process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b'
    );
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
