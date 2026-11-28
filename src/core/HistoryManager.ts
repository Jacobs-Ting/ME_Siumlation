/** Snapshot-based undo/redo over the serialisable design state (sources excluded: they are immutable). */
export class HistoryManager {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  constructor(private limit = 120) {}
  push(snapshot: string) {
    if (this.undoStack[this.undoStack.length - 1] === snapshot) return;
    this.undoStack.push(snapshot);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }
  undo(current: string): string | null {
    if (!this.undoStack.length) return null;
    this.redoStack.push(current);
    return this.undoStack.pop()!;
  }
  redo(current: string): string | null {
    if (!this.redoStack.length) return null;
    this.undoStack.push(current);
    return this.redoStack.pop()!;
  }
  clear() { this.undoStack = []; this.redoStack = []; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
}
