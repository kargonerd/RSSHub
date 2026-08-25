import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/parse-date';
import rssParser from '@/utils/rss-parser';

import { parseArticle, rootUrl } from './utils';

const siteTitleMapping = {
    '/': 'News',
    politics: 'Politics',
    business: 'Business',
    markets: 'Markets',
    technology: 'Technology',
    wealth: 'Wealth',
    bview: 'Opinion',
    businessweek: 'Businessweek',
    economics: 'Economics',
    industries: 'Industries',
    crypto: 'Crypto',
    asia: 'Asia',
    ai: 'AI',
};

const sectionPageMapping = {
    asia: 'https://brp-prod-bcc.bloomberg.com/asia',
    ai: 'https://brp-prod-bcc.bloomberg.com/technology-ai',
};

// Bloomberg removed the per-site news sitemaps; map legacy site IDs to the equivalent RSS feeds
const legacySiteMapping = {
    bpol: 'politics',
    bbiz: 'business',
};

export const route: Route = {
    path: '/:site?',
    categories: ['finance'],
    view: ViewType.Articles,
    example: '/bloomberg/business',
    parameters: {
        site: {
            description: 'Site ID, can be found below',
            options: Object.entries(siteTitleMapping).map(([key, value]) => ({ value: key, label: value })),
        },
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'Bloomberg Site',
    maintainers: ['bigfei', 'kargonerd'],
    description: `| Site ID      | Title        |
| ------------ | ------------ |
| /            | News         |
| politics     | Politics     |
| business     | Business     |
| markets      | Markets      |
| technology   | Technology   |
| wealth       | Wealth       |
| bview        | Opinion      |
| businessweek | Businessweek |
| economics    | Economics    |
| industries   | Industries   |
| crypto       | Crypto       |
| asia         | Asia         |
| ai           | AI           |

Legacy site IDs \`bpol\` and \`bbiz\` still work as aliases of \`politics\` and \`business\`.`,
    handler,
};

async function handler(ctx) {
    const site = ctx.req.param('site');
    const mappedSite = site ? (legacySiteMapping[site] ?? site) : undefined;

    if (mappedSite && Object.hasOwn(sectionPageMapping, mappedSite)) {
        return getSectionPage(ctx, mappedSite);
    }

    const currentUrl = mappedSite ? `${rootUrl}/${mappedSite}/news.rss` : `${rootUrl}/news.rss`;

    const feed = await rssParser.parseString(await ofetch(currentUrl));
    const list = feed.items.slice(0, ctx.req.query('limit') ? Number.parseInt(ctx.req.query('limit')) : 50).map((item) => ({
        title: item.title,
        link: item.link,
        pubDate: item.pubDate ? parseDate(item.pubDate) : undefined,
        description: item.content,
    }));
    const items = ctx.req.query('fulltext') === 'true' ? await pMap(list, (item) => parseArticle(item), { concurrency: 1 }) : list;
    return {
        title: `Bloomberg - ${siteTitleMapping[mappedSite ?? '/'] ?? feed.title}`,
        link: feed.link ?? currentUrl,
        item: items,
    };
}

const getSectionPage = async (ctx, site: keyof typeof sectionPageMapping) => {
    const currentUrl = sectionPageMapping[site];
    const response = await ofetch.raw(currentUrl, {
        parseResponse: (text) => text,
        timeout: 60000,
    });
    const $ = load(response._data);
    const itemMap = new Map<string, DataItem>();

    $('a[href*="/news/articles/"]').each((_, element) => {
        const anchor = $(element);
        if (anchor.attr('data-component') === 'image-media-link') {
            return;
        }

        const href = anchor.attr('href');
        const title = anchor.find('[data-component="headline"]').first().text().trim() || anchor.text().trim();
        if (!href || !title || (site === 'ai' && !href.includes('srnd=technology-ai'))) {
            return;
        }

        const link = new URL(href, 'https://www.bloomberg.com');
        link.search = '';
        if (!itemMap.has(link.href)) {
            itemMap.set(link.href, {
                title,
                link: link.href,
                description: anchor.find('[data-component="summary"]').html() || undefined,
            });
        }
    });

    const limit = ctx.req.query('limit') ? Number.parseInt(ctx.req.query('limit')) : 50;

    return {
        title: `Bloomberg - ${siteTitleMapping[site]}`,
        link: `https://www.bloomberg.com/${site === 'ai' ? 'ai' : site}`,
        item: itemMap.values().toArray().slice(0, limit),
    };
};
