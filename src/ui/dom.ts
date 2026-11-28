type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el: HTMLElement) { while (el.firstChild) el.removeChild(el.firstChild); }

export function section(title: string, ...children: (Child | Child[])[]) {
  return h('section', { class: 'panel-section' }, h('h3', {}, title), ...children);
}

export function badge(text: string, kind: 'pass' | 'warn' | 'fail' | 'nv' | 'info' | 'draft' | 'lock' = 'info') {
  return h('span', { class: `badge badge-${kind}` }, text);
}

export interface NumOpts { min?: number; max?: number; step?: number; unit?: string; disabled?: boolean; key?: string; hint?: string }

export function numField(label: string, value: number, onCommit: (v: number) => void, o: NumOpts = {}) {
  const input = h('input', { type: 'number', value: Number.isFinite(value) ? String(round(value)) : '', step: String(o.step ?? 0.1), disabled: o.disabled, dataset: { key: o.key ?? label } }) as HTMLInputElement;
  if (o.min !== undefined) input.min = String(o.min);
  if (o.max !== undefined) input.max = String(o.max);
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (!Number.isFinite(v) || (o.min !== undefined && v < o.min) || (o.max !== undefined && v > o.max)) {
      input.classList.add('invalid');
      input.title = `數值必須是數字${o.min !== undefined ? `，且 ≥ ${o.min}` : ''}${o.max !== undefined ? `，且 ≤ ${o.max}` : ''}`;
      setTimeout(() => { input.value = String(round(value)); input.classList.remove('invalid'); }, 1200);
      return;
    }
    onCommit(v);
  });
  return h('label', { class: 'field', title: o.hint ?? '' }, h('span', { class: 'field-label' }, label), h('span', { class: 'field-input' }, input, o.unit ? h('span', { class: 'unit' }, o.unit) : null));
}

export function selectField<T extends string>(label: string, value: T, options: [T, string][], onChange: (v: T) => void, o: { disabled?: boolean; key?: string; hint?: string } = {}) {
  const sel = h('select', { disabled: o.disabled, dataset: { key: o.key ?? label }, onchange: (e: Event) => onChange((e.target as HTMLSelectElement).value as T) }, ...options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
  return h('label', { class: 'field', title: o.hint ?? '' }, h('span', { class: 'field-label' }, label), h('span', { class: 'field-input' }, sel));
}

export function checkField(label: string, checked: boolean, onChange: (v: boolean) => void, o: { disabled?: boolean; hint?: string } = {}) {
  return h('label', { class: 'field check', title: o.hint ?? '' }, h('input', { type: 'checkbox', checked, disabled: o.disabled, onchange: (e: Event) => onChange((e.target as HTMLInputElement).checked) }), h('span', {}, label));
}

export function textField(label: string, value: string, onCommit: (v: string) => void, o: { disabled?: boolean; key?: string; multiline?: boolean } = {}) {
  const input = o.multiline
    ? h('textarea', { value, disabled: o.disabled, rows: 3, dataset: { key: o.key ?? label } })
    : h('input', { type: 'text', value, disabled: o.disabled, dataset: { key: o.key ?? label } });
  input.addEventListener('change', () => onCommit((input as HTMLInputElement).value.slice(0, 2000)));
  return h('label', { class: 'field', }, h('span', { class: 'field-label' }, label), h('span', { class: 'field-input' }, input));
}

export function button(label: string, onClick: () => void, o: { kind?: 'primary' | 'danger' | 'ghost'; disabled?: boolean; title?: string } = {}) {
  return h('button', { class: `btn ${o.kind ? `btn-${o.kind}` : ''}`, disabled: o.disabled, title: o.title ?? '', onclick: onClick }, label);
}

export function kv(rows: [string, Child][]) {
  return h('table', { class: 'kv' }, ...rows.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))));
}

const round = (v: number) => Math.round(v * 10000) / 10000;

/** Re-render helper that keeps keyboard focus on the same logical input. */
export function preserveFocus(container: HTMLElement, render: () => void) {
  const a = document.activeElement as HTMLElement | null;
  const key = a && container.contains(a) ? a.dataset.key : undefined;
  const scroll = container.scrollTop;
  render();
  container.scrollTop = scroll;
  if (key) (container.querySelector(`[data-key="${CSS.escape(key)}"]`) as HTMLElement | null)?.focus();
}

let toastHost: HTMLElement | null = null;
export function toast(msg: string, kind: 'info' | 'error' | 'ok' = 'info', ms = 4000) {
  if (!toastHost) { toastHost = h('div', { class: 'toasts' }); document.body.append(toastHost); }
  const t = h('div', { class: `toast toast-${kind}` }, msg);
  toastHost.append(t);
  setTimeout(() => t.remove(), ms);
}

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((res) => {
    const i = h('input', { type: 'file', accept, style: 'display:none' }) as HTMLInputElement;
    i.addEventListener('change', () => { res(i.files?.[0] ?? null); i.remove(); });
    document.body.append(i);
    i.click();
  });
}
