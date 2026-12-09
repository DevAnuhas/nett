import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/** Everything public may be read. The news pages are answers to something a person did, not pages to find. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/news/'] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
