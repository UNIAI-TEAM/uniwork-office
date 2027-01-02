// The `../src/renderer/open-document` stand-in of the tests that drive App on a file that can
// change under it. No static imports: the mock factory loads this file while the module graph does.
export const view = {
  /** holds the next reads of the file open until it settles */
  gate: null as Promise<void> | null,
  /** the "file was replaced" callback of every reader, in the order they were opened */
  stales: [] as Array<() => void>,
}

interface RangeApi {
  readFileChunk(
    path: string,
    start: number,
    end: number,
  ): Promise<{ data: Uint8Array; fileSize: number; mtimeMs: number }>
}

export async function openDocumentMock() {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const { createRequire } = await import('node:module')
  const { pathToFileURL } = await import('node:url')
  const worker = createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
  const load = (bytes: Uint8Array) => {
    // the app points this at a bundler URL, which Node cannot import
    GlobalWorkerOptions.workerSrc = pathToFileURL(worker).href
    return getDocument({ data: bytes.slice() })
  }
  return {
    StaleSourceError: class extends Error {},
    // the app reads the file by ranges: the mock takes it whole through the same bridge
    loadPdfForView: async (
      api: RangeApi,
      path: () => string,
      _password: string | undefined,
      onStale: () => void,
    ) => {
      await view.gate
      const { fileSize, mtimeMs } = await api.readFileChunk(path(), 0, 0)
      const { data } = await api.readFileChunk(path(), 0, fileSize)
      view.stales.push(onStale)
      return { task: load(data), fileSize, mtimeMs }
    },
    withLoadedPdf: async (bytes: Uint8Array, _: unknown, run: (doc: unknown) => unknown) => {
      const task = load(bytes)
      try {
        return await run(await task.promise)
      } finally {
        await task.destroy()
      }
    },
  }
}
