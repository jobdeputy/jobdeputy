import { useEffect } from 'react';
import { toolFaqData } from '@/components/public/page-head.ts';

/**
 * A tool page's FAQ as schema.org data, in the head while the page is open. The page's own file
 * already carries it (#603): that one is replaced, so there is never a second. `faq` is a constant.
 */
export function useFaqData(faq: readonly (readonly [string, string])[]) {
  useEffect(() => {
    document.querySelector('head script[type="application/ld+json"]')?.remove();
    const data = document.createElement('script');
    data.type = 'application/ld+json';
    data.textContent = toolFaqData(faq);
    document.head.append(data);
    return () => data.remove();
  }, [faq]);
}
