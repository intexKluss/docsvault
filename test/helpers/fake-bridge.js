export function fakeBridge(warmUpError) {
  var toolPrefixes = [];
  return {
    toolPrefixes,
    async createSession(toolPrefix) {
      toolPrefixes.push(toolPrefix);
      var ready = false;
      var destroyed = false;
      return {
        toolPrefix,
        get ready() {
          return ready;
        },
        get destroyed() {
          return destroyed;
        },
        async warmUp() {
          if (warmUpError) {
            throw new Error(warmUpError);
          }

          ready = true;
        },
        async *send() {
          yield { type: 'chunk', content: 'ok' };
          yield { type: 'done' };
        },
        async destroy() {
          destroyed = true;
        },
      };
    },
  };
}
