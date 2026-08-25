import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/parse-date';

const rootUrl = 'https://www.news.cn';
const sections: Record<string, { title: string; pagePath: string; articlePaths: string[] }> = {
    politics: { title: '时政', pagePath: '/politics/index.html', articlePaths: ['/politics/'] },
    world: { title: '国际', pagePath: '/world/index.html', articlePaths: ['/world/'] },
    fortune: { title: '财经', pagePath: '/fortune/index.htm', articlePaths: ['/fortune/'] },
    comments: { title: '网评', pagePath: '/comments/index.html', articlePaths: ['/comments/'] },
    'hong-kong-macao': { title: '港澳', pagePath: '/gangao/index.html', articlePaths: ['/gangao/'] },
    taiwan: { title: '台湾', pagePath: '/tw/index.html', articlePaths: ['/tw/'] },
    military: { title: '军事', pagePath: '/milpro/index.htm', articlePaths: ['/mil/', '/milpro/'] },
    law: { title: '法律', pagePath: '/law/index.html', articlePaths: ['/law/'] },
    finance: { title: '金融', pagePath: '/money/index.html', articlePaths: ['/money/'] },
};

export const route: Route = {
    path: '/category/:section',
    categories: ['traditional-media'],
    example: '/news/category/world',
    parameters: {
        section: {
            description: '频道 ID',
            options: Object.entries(sections).map(([value, section]) => ({ value, label: section.title })),
        },
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '频道',
    maintainers: ['kargonerd'],
    handler,
};

async function handler(ctx) {
    const sectionId = ctx.req.param('section');
    const section = sections[sectionId];
    if (!section) {
        throw new InvalidParameterError(`不支持的新华网频道：${sectionId}`);
    }
    const limit = Math.min(Number.parseInt(ctx.req.query('limit') || '30'), 100);
    const currentUrl = new URL(section.pagePath, rootUrl).href;
    const listingHtml = await ofetch(currentUrl);
    const $ = load(listingHtml);
    const links = new Map<string, string>();

    $('a[href]').each((_, element) => {
        if (links.size >= limit) {
            return;
        }
        const href = $(element).attr('href');
        if (!href) {
            return;
        }
        try {
            const url = new URL(href, currentUrl);
            if (url.hostname !== 'www.news.cn' || section.articlePaths.every((path) => !url.pathname.startsWith(path)) || !/\/20\d{6}\//.test(url.pathname)) {
                return;
            }
            links.set(url.href, $(element).text().trim());
        } catch {
            // Ignore malformed links in the channel page.
        }
    });

    const items = await pMap(
        links,
        async ([link, listingTitle]) => {
            try {
                return await cache.tryGet(link, () => fetchArticle(link, listingTitle, section.title));
            } catch {
                const pubDate = dateFromUrl(link);
                return listingTitle && pubDate ? { title: listingTitle, link, pubDate, category: [section.title] } : undefined;
            }
        },
        { concurrency: 8 }
    );

    return {
        title: `新华网 - ${section.title}`,
        link: currentUrl,
        language: 'zh-CN' as const,
        item: items.filter((item): item is DataItem => item !== undefined),
    };
}

async function fetchArticle(link: string, listingTitle: string, category: string): Promise<DataItem> {
    const html = await ofetch(link);
    const $ = load(html);
    const title = $('meta[property="og:title"]').attr('content') ?? $('h1').first().text().trim() ?? listingTitle;
    const published = $('meta[property="article:published_time"], meta[name="pubdate"], meta[name="date"]').first().attr('content');
    return {
        title,
        link,
        pubDate: published ? parseDate(published) : dateFromUrl(link),
        description: $('#detailContent, [itemprop="articleBody"], article').first().html() ?? undefined,
        author: $('meta[name="author"]').attr('content') ?? $('.source').first().text().trim(),
        category: [category],
    };
}

function dateFromUrl(link: string): Date | undefined {
    const date = new URL(link).pathname.match(/\/(20\d{2})(\d{2})(\d{2})\//);
    return date ? parseDate(`${date[1]}-${date[2]}-${date[3]}`) : undefined;
}
