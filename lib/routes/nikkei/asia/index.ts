import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/parse-date';

const rootUrl = 'https://asia.nikkei.com';
const categoryMapping = {
    china: { path: 'location/east-asia/china', title: 'China' },
    japan: { path: 'location/east-asia/japan', title: 'Japan' },
    'southeast-asia': { path: 'location/southeast-asia', title: 'Southeast Asia' },
    india: { path: 'location/south-asia/india', title: 'India' },
    'east-asia': { path: 'location/east-asia', title: 'East Asia' },
    'south-asia': { path: 'location/south-asia', title: 'South Asia' },
    'central-asia': { path: 'location/central-asia', title: 'Central Asia' },
    oceania: { path: 'location/oceania', title: 'Oceania' },
    business: { path: 'business', title: 'Business' },
    markets: { path: 'business/markets', title: 'Markets' },
    tech: { path: 'business/tech', title: 'Tech' },
    politics: { path: 'politics', title: 'Politics' },
    economy: { path: 'economy', title: 'Economy' },
};

export const route: Route = {
    path: '/asia/:category?',
    categories: ['traditional-media'],
    example: '/nikkei/asia/china',
    parameters: {
        category: {
            description: 'Category; leave blank for latest news',
            options: Object.entries(categoryMapping).map(([value, item]) => ({ value, label: item.title })),
        },
    },
    radar: [
        {
            source: ['asia.nikkei.com/'],
        },
    ],
    name: 'Nikkei Asia',
    maintainers: ['rainrdx', 'kargonerd'],
    handler,
    url: 'asia.nikkei.com',
};

async function handler(ctx) {
    const category = ctx.req.param('category') as keyof typeof categoryMapping | undefined;
    const limit = ctx.req.query('limit') ? Number.parseInt(ctx.req.query('limit')) : 20;
    let list: DataItem[];
    let link = rootUrl;
    let title = 'Nikkei Asia';

    if (category) {
        const categoryInfo = categoryMapping[category];
        if (!categoryInfo) {
            throw new InvalidParameterError(`Invalid category: ${category}`);
        }
        link = `${rootUrl}/${categoryInfo.path}`;
        title = `Nikkei Asia - ${categoryInfo.title}`;
        const response = await got(link);
        const $ = load(response.data);
        const itemMap = new Map<string, DataItem>();

        $('[class*="ArticleCard"][class*="Headline"] a[href]').each((_, element) => {
            const anchor = $(element);
            const href = anchor.attr('href');
            const itemTitle = anchor.text().trim();
            if (!href || !itemTitle) {
                return;
            }

            const itemLink = new URL(href, rootUrl).href;
            if (!itemMap.has(itemLink)) {
                itemMap.set(itemLink, {
                    title: itemTitle,
                    link: itemLink,
                    category: [categoryInfo.title],
                });
            }
        });
        list = itemMap.values().toArray().slice(0, limit);
    } else {
        const response = await got({
            method: 'get',
            url: `${rootUrl}/api/__service/next_api/v1/graphql`,
            searchParams: {
                operationName: 'GetLatestHeadlinesStream',
                variables: '{}',
                extensions: '{"persistedQuery":{"version":1,"sha256Hash":"287aed8784a3f55ad444bb6b550ebdafb40b0da60c7800081e7343d889975fe8"}}',
            },
            headers: {
                'content-type': 'application/json',
            },
        });

        list = response.data.data.getLatestHeadlines.items.slice(0, limit).map((item) => ({
            title: item.name,
            link: new URL(item.path, rootUrl).href,
            pubDate: parseDate(item.displayDate * 1000),
            category: [item.primaryTag.name],
        }));
    }

    const items = ctx.req.query('fulltext') === 'true' ? await pMap(list, parseArticle, { concurrency: 3 }) : list;

    return {
        title,
        link,
        image: 'https://main-asianreview-nikkei.content.pugpig.com/pugpig_assets/admin/pub120x120.jpg',
        item: items,
    };
}

const parseArticle = (item: DataItem) =>
    cache.tryGet(item.link!, async () => {
        try {
            const response = await got(item.link!);
            const $ = load(response.data);
            const schemaText = $('script[type="application/ld+json"]').first().text();
            const schema = schemaText ? JSON.parse(schemaText) : {};
            const author = Array.isArray(schema.author) ? schema.author.map((entry) => entry.name).join(', ') : schema.author?.name;
            return {
                ...item,
                title: schema.headline || item.title,
                pubDate: schema.datePublished ? parseDate(schema.datePublished) : item.pubDate,
                category: schema.articleSection ? [schema.articleSection] : item.category,
                description: $('[class*="NewsArticle_newsArticleContent"]').first().html() || item.description,
                author,
            };
        } catch {
            return item;
        }
    });
