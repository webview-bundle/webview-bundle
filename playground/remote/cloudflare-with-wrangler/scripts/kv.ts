import { cloudflareApi } from 'wvb-playground-tools/cloudflare';

const PER_PAGE = 100;

export async function findKvNamespaceId(title: string): Promise<string | undefined> {
  for (let page = 1; ; page += 1) {
    const namespaces =
      (await cloudflareApi<{ id: string; title: string }[]>(
        'GET',
        `/storage/kv/namespaces?page=${page}&per_page=${PER_PAGE}`
      )) ?? [];
    const namespace = namespaces.find(x => x.title === title);
    if (namespace != null || namespaces.length < PER_PAGE) {
      return namespace?.id;
    }
  }
}
