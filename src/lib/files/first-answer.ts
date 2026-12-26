// Asks for something that now and then gets no answer at all, neither a yes nor
// a no. Once an asking has been waited for long enough, or has failed, the same
// is asked once more. The first answer counts, whichever asking it is for: one
// that was only slow is still heard. `waits` says how long each asking is
// waited for, in milliseconds. After the last one, or once every asking has
// failed, this fails too.
export function firstAnswer<Answer>(ask: () => Promise<Answer>, waits: readonly number[]): Promise<Answer> {
  return new Promise((resolve, reject) => {
    let asked = 0;
    let stillOut = 0;
    let isOver = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const end = (tell: () => void) => {
      isOver = true;
      clearTimeout(timer);
      tell();
    };
    const askOnce = () => {
      const turn = asked;
      asked += 1;
      stillOut += 1;
      clearTimeout(timer);
      timer = setTimeout(() => (asked < waits.length ? askOnce() : end(() => reject(new Error("No answer came.")))), waits[turn]);
      ask().then(
        (answer) => end(() => resolve(answer)),
        (problem: unknown) => {
          stillOut -= 1;
          if (isOver) {
            return;
          }
          if (asked < waits.length) {
            // Another one is already out when this one had been given up.
            if (asked === turn + 1) {
              askOnce();
            }
          } else if (stillOut === 0) {
            end(() => reject(problem));
          }
        },
      );
    };
    askOnce();
  });
}
