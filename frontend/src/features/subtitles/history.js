export function createHistory({ limit = 100, pause = 1000, now = () => performance.now() } = {}) {
  let past = [];
  let future = [];
  let lastKey = null;
  let lastTime = 0;
  let pressed = false;
  let joined = false;

  function step(from, to, current) {
    lastKey = null;
    if (!from.length) return null;
    to.push(current);
    return from.pop();
  }

  return {
    record(before, key = null) {
      const time = now();
      const follows = key !== null && key === lastKey && (joined || time - lastTime < pause);
      if (!follows) past = [...past, before].slice(-limit);
      future = [];
      lastKey = key;
      lastTime = time;
      joined = pressed;
    },
    press() {
      pressed = true;
      joined = false;
    },
    release() {
      pressed = false;
      joined = false;
    },
    undo: current => step(past, future, current),
    redo: current => step(future, past, current)
  };
}
