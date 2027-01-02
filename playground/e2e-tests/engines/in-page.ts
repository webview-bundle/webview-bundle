import type { SemanticNode } from '@e2e-dev/core/engine';

/** What the page reports of an element. The type is the one that `locate` answers with. */
type PageNode = Omit<SemanticNode, 'ref' | 'children'> & { id: string; children: PageNode[] };

export interface PageSnapshot {
  url: string;
  viewport: { width: number; height: number };
  root: PageNode;
}

interface NodeRegistry {
  ids: WeakMap<Element, string>;
  elements: Map<string, WeakRef<Element>>;
}

declare global {
  interface Window {
    __e2eNodes?: NodeRegistry;
  }
}

/**
 * Reads the document as a semantic tree. Runs in the page, so it cannot use anything outside its
 * body. Roles and names cover plain HTML, not the whole accessible name computation.
 *
 * Returns a {@link PageSnapshot} as JSON, as WebDriver would turn the missing fields into `null`.
 */
export function readPage(): string {
  const ROLES: Record<string, string> = {
    BUTTON: 'button',
    H1: 'heading',
    H2: 'heading',
    H3: 'heading',
    H4: 'heading',
    H5: 'heading',
    H6: 'heading',
    IMG: 'img',
    LI: 'listitem',
    OL: 'list',
    P: 'paragraph',
    TEXTAREA: 'textbox',
    UL: 'list',
  };
  const INPUT_ROLES: Record<string, string> = {
    button: 'button',
    checkbox: 'checkbox',
    radio: 'radio',
    submit: 'button',
  };
  const NAMED_BY_CONTENT = ['button', 'heading', 'link'];
  const SKIPPED = ['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'];

  window.__e2eNodes ??= { ids: new WeakMap(), elements: new Map() };
  const registry = window.__e2eNodes;

  function idOf(element: Element): string {
    let id = registry.ids.get(element);
    if (id == null) {
      // The time keeps the ids apart from those of the previous documents.
      id = `${performance.timeOrigin}-${registry.elements.size}`;
      registry.ids.set(element, id);
      registry.elements.set(id, new WeakRef(element));
    }
    return id;
  }

  function roleOf(element: Element): string | undefined {
    const role = element.getAttribute('role');
    if (role != null) {
      return role;
    }
    if (element instanceof HTMLAnchorElement) {
      return element.hasAttribute('href') ? 'link' : undefined;
    }
    if (element instanceof HTMLInputElement) {
      return element.type === 'password' ? undefined : (INPUT_ROLES[element.type] ?? 'textbox');
    }
    return ROLES[element.tagName];
  }

  function textOf(element: Element): string {
    return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  function nameOf(element: Element, role: string | undefined): string | undefined {
    const label =
      element.getAttribute('aria-label') ??
      (element as HTMLInputElement).labels?.[0]?.textContent?.trim() ??
      element.getAttribute('alt');
    if (label != null) {
      return label;
    }
    return role != null && NAMED_BY_CONTENT.includes(role) ? textOf(element) : undefined;
  }

  function read(element: Element): PageNode {
    const role = roleOf(element);
    const { x, y, width, height } = element.getBoundingClientRect();
    const isField = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
    const isSecure = element instanceof HTMLInputElement && element.type === 'password';
    return {
      id: idOf(element),
      role,
      name: nameOf(element, role),
      text: textOf(element),
      value: isField && !isSecure ? element.value : undefined,
      testId: element.getAttribute('data-testid') ?? undefined,
      level: /^H[1-6]$/.test(element.tagName) ? Number(element.tagName[1]) : undefined,
      attributes: Object.fromEntries(
        [...element.attributes]
          .filter(x => !isSecure || x.name !== 'value')
          .map(x => [x.name, x.value])
      ),
      rect: { x, y, width, height },
      states: {
        hidden: width === 0 || height === 0 || getComputedStyle(element).visibility !== 'visible',
        disabled: element.matches(':disabled'),
        focused: element === document.activeElement,
        secure: isSecure,
      },
      children: [...element.children].filter(x => !SKIPPED.includes(x.tagName)).map(read),
    };
  }

  const snapshot: PageSnapshot = {
    url: location.href,
    viewport: { width: innerWidth, height: innerHeight },
    root: read(document.body),
  };
  return JSON.stringify(snapshot);
}

/** Returns the element of a node that {@link readPage} reported, or `null` if it is gone. */
export function findElement(id: string): Element | null {
  const element = window.__e2eNodes?.elements.get(id)?.deref();
  return element?.isConnected ? element : null;
}
