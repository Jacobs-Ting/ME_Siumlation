type Handler<T> = (payload: T) => void;
export class EventBus<Events extends Record<string, unknown>> {
  private map = new Map<keyof Events, Set<Handler<unknown>>>();
  on<K extends keyof Events>(k: K, h: Handler<Events[K]>): () => void {
    if (!this.map.has(k)) this.map.set(k, new Set());
    this.map.get(k)!.add(h as Handler<unknown>);
    return () => this.map.get(k)?.delete(h as Handler<unknown>);
  }
  emit<K extends keyof Events>(k: K, payload: Events[K]) {
    this.map.get(k)?.forEach((h) => { try { h(payload); } catch (e) { console.error(e); } });
  }
}
