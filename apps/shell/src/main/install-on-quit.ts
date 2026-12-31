/**
 * "Install now" waits behind the ordinary quit. The installer must not start while a page or a
 * document still has a question to ask: the quit's own close guards ask it, one "stay" calls the
 * install off, and the installer is handed over only after everything closed and the edit locks
 * went back.
 */
export function createInstallOnQuit(quit: () => void) {
  let waiting: (() => void) | null = null
  return {
    request(install: () => void): void {
      waiting = install
      quit()
    },
    /** the quit was called off */
    callOff(): void {
      waiting = null
    },
    /** the installer to hand over at will-quit, once; null when this quit installs nothing */
    take(): (() => void) | null {
      const install = waiting
      waiting = null
      return install
    },
  }
}
