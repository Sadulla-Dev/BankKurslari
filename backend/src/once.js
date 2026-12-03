// One computation per key at a time: callers that arrive while it runs share its result instead of starting
// another (the boot warm-up and the first client request used to each rebuild the branch list).
const running = new Map();

export function once(key, compute) {
  let promise = running.get(key);
  if (!promise) {
    promise = Promise.resolve().then(compute).finally(() => running.delete(key));
    running.set(key, promise);
  }
  return promise;
}
