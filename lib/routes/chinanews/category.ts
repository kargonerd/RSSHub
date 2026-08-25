import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/parse-date';

const rootUrl = 'https://www.chinanews.com.cn';
const sections: Record<string, { title: string; pagePath: string; articlePath: string }> = {
    politics: { title: '时政', pagePath: '/china/', articlePath: '/gn/' },
    finance: { title: '财经', pagePath: '/finance/', articlePath: '/cj/' },
    world: { title: '国际', pagePath: '/world/', articlePath: '/gj/' },
    society: { title: '社会', pagePath: '/society/', articlePath: '/sh/' },
};

export const route: Route = {
    path: '/category/:section',
    categories: ['traditional-media'],
    example: '/chinanews/category/world',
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
        throw new InvalidParameterError(`不支持的中国新闻网频道：${sectionId}`);
    }
    const limit = Math.min(Number.parseInt(ctx.req.query('limit') || '50'), 100);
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
            if (url.hostname !== 'www.chinanews.com.cn' || !url.pathname.startsWith(section.articlePath) || !dateFromUrl(url.href)) {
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
        title: `中国新闻网 - ${section.title}`,
        link: currentUrl,
        language: 'zh-CN' as const,
        item: items.filter((item): item is DataItem => item !== undefined),
    };
}

async function fetchArticle(link: string, listingTitle: string, category: string): Promise<DataItem> {
    const html = await ofetch(link);
    const $ = load(html);
    const title = $('meta[property="og:title"]').attr('content') ?? $('h1').first().text().trim() ?? listingTitle;
    const publishedText = html.match(/(20\d{2}年\d{2}月\d{2}日\s*\d{2}:\d{2})/)?.[1];
    return {
        title,
        link,
        pubDate: publishedText ? parseDate(publishedText, 'YYYY年MM月DD日 HH:mm') : dateFromUrl(link),
        description: $('.content_desc, .left_zw, [itemprop="articleBody"], article').first().html() ?? undefined,
        author: $('meta[name="author"]').attr('content') ?? $('a.source').first().text().trim(),
        category: [category],
    };
}

function dateFromUrl(link: string): Date | undefined {
    const date = new URL(link).pathname.match(/\/(20\d{2})\/(\d{2})-(\d{2})\//);
    return date ? parseDate(`${date[1]}-${date[2]}-${date[3]}`) : undefined;
}
