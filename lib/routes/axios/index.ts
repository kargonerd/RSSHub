import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/parse-date';
import rssParser from '@/utils/rss-parser';

const rootUrl = 'https://www.axios.com/';
const feedUrl = 'https://api.axios.com/feed/';
const newsSitemapUrl = 'https://www.axios.com/sitemaps/news.xml';
const latestSitemapUrl = 'https://www.axios.com/sitemaps/last200.xml';

export const route: Route = {
    path: '/',
    categories: ['traditional-media'],
    example: '/axios',
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.axios.com/'],
        },
    ],
    name: 'Latest',
    maintainers: ['kargonerd'],
    handler,
    url: 'www.axios.com',
    description: 'Combines the latest and Google News sitemaps for URL discovery. Add `fulltext=true` to overlay content from the official full-text feed.',
};

async function handler(ctx) {
    const [newsSitemap, latestSitemap] = await Promise.all([fetchText(newsSitemapUrl), fetchText(latestSitemapUrl)]);
    const feedItems = ctx.req.query('fulltext') === 'true' ? await getFeedItems() : new Map<string, DataItem>();
    const newsItems = parseNewsSitemap(newsSitemap);
    const latestLinks = parseSitemapLinks(latestSitemap);
    const itemMap = new Map<string, DataItem>();

    for (const link of latestLinks) {
        itemMap.set(
            link,
            feedItems.get(link) ??
                newsItems.get(link) ?? {
                    title: link,
                    link,
                }
        );
    }
    for (const [link, item] of feedItems) {
        if (!itemMap.has(link)) {
            itemMap.set(link, item);
        }
    }

    const limit = ctx.req.query('limit') ? Number.parseInt(ctx.req.query('limit')) : 200;
    return {
        title: 'Axios',
        link: rootUrl,
        item: itemMap.values().toArray().slice(0, limit),
    };
}

const getFeedItems = async () => {
    const feed = await rssParser.parseString(await fetchText(feedUrl));
    return new Map<string, DataItem>(
        feed.items.flatMap((item) => {
            if (!item.link || !item.title) {
                return [];
            }
            const link = normalizeLink(item.link);
            return [
                [
                    link,
                    {
                        title: item.title,
                        link,
                        pubDate: item.pubDate ? parseDate(item.pubDate) : undefined,
                        description: item.content,
                        author: item.creator,
                        category: item.categories,
                    },
                ] as const,
            ];
        })
    );
};

const fetchText = async (url: string) => {
    const response = await ofetch.raw(url, {
        parseResponse: (text) => text,
    });
    return response._data;
};

const normalizeLink = (link: string) => {
    const url = new URL(link);
    url.search = '';
    url.hash = '';
    return url.href;
};

const parseSitemapLinks = (xml: string) => {
    const $ = load(xml, { xmlMode: true });
    return $('url > loc')
        .toArray()
        .map((element) => normalizeLink($(element).text()))
        .filter((link) => link.startsWith(rootUrl));
};

const parseNewsSitemap = (xml: string) => {
    const $ = load(xml, { xmlMode: true });
    const items = new Map<string, DataItem>();
    $('url').each((_, element) => {
        const node = $(element);
        const rawLink = node.find('loc').first().text();
        const title = node
            .find(String.raw`news\:title`)
            .first()
            .text();
        if (!rawLink || !title) {
            return;
        }
        const link = normalizeLink(rawLink);
        const publishedAt = node
            .find(String.raw`news\:publication_date`)
            .first()
            .text();
        items.set(link, {
            title,
            link,
            pubDate: publishedAt ? parseDate(publishedAt) : undefined,
        });
    });
    return items;
};
