// Share immutable GPU resources while live, keep hot crowd geometry between spawns.
export class Pool {
  entries = new Map();
  constructor(capacity = 0) {
    this.capacity = capacity;
  }
  acquire(key, make, releases) {
    let item = this.entries.get(key);
    if (!item) {
      item = { value: make(), refs: 0 };
      this.entries.set(key, item);
    }
    item.refs++;
    releases.push(() => {
      if (--item.refs === 0) {
        this.entries.delete(key);
        this.entries.set(key, item);
        this.trim(this.capacity);
      }
    });
    return item.value;
  }
  trim(limit = 0) {
    for (const [key, item] of this.entries) {
      if (this.entries.size <= limit) break;
      if (!item.refs) {
        item.value.dispose();
        this.entries.delete(key);
      }
    }
  }
}
export const shared = new Pool();
