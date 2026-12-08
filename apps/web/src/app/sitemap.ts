import { MetadataRoute } from 'next';

// The whole public site is one page
export default function sitemap(): MetadataRoute.Sitemap {
    return [
        {
            url: 'https://lms.amberbisht.me',
            lastModified: new Date(),
            changeFrequency: 'daily',
            priority: 1,
        },
    ];
}
