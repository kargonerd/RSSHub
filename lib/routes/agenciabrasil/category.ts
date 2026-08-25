import { load } from 'cheerio';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import got from '@/utils/got';

const rootUrl = 'https://agenciabrasil.ebc.com.br';
const categoryMapping = {
    culture: { path: 'cultura', title: 'Culture' },
    economy: { path: 'economia', title: 'Economy' },
    education: { path: 'educacao', title: 'Education' },
    general: { path: 'geral', title: 'General' },
    health: { path: 'saude', title: 'Health' },
    'human-rights': { path: 'direitos-humanos', title: 'Human Rights' },
};

export const route: Route = {
    path: '/:category',
    categories: ['traditional-media'],
    example: '/agenciabrasil/economy',
    parameters: {
        category: {
            description: 'Category',
            options: Object.entries(categoryMapping).map(([value, item]) => ({ value, label: item.title })),
        },
    },
    radar: [
        {
            source: ['agenciabrasil.ebc.com.br/en/:category'],
        },
    ],
    name: 'Category',
    maintainers: ['kargonerd'],
    handler,
    url: 'agenciabrasil.ebc.com.br',
};

async function handler(ctx) {
    const category = ctx.req.param('category') as keyof typeof categoryMapping;
    const categoryInfo = categoryMapping[category];
    if (!categoryInfo) {
        throw new InvalidParameterError(`Invalid category: ${category}`);
    }
    const currentUrl = `${rootUrl}/en/${categoryInfo.path}`;
    const response = await got(currentUrl);
    const $ = load(response.data);
    const itemMap = new Map<string, DataItem>();

    $('a.link-noticia[href], a.titulo-noticia-interna[href], a.titulo-noticia[href]').each((_, element) => {
        const anchor = $(element);
        const href = anchor.attr('href');
        if (!href?.startsWith(`/en/${categoryInfo.path}/noticia/`)) {
            return;
        }

        const title = anchor.find('h1, h2, h3').first().text().trim() || anchor.text().trim();
        if (!title) {
            return;
        }

        const link = new URL(href, rootUrl).href;
        if (!itemMap.has(link)) {
            itemMap.set(link, {
                title,
                link,
                category: [categoryInfo.title],
            });
        }
    });

    const limit = ctx.req.query('limit') ? Number.parseInt(ctx.req.query('limit')) : 20;
    return {
        title: `Agência Brasil - ${categoryInfo.title}`,
        link: currentUrl,
        item: itemMap.values().toArray().slice(0, limit),
    };
}
