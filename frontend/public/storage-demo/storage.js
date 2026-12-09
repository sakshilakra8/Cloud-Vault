const chunkSize = 1024 * 1024
const form = document.querySelector('form')
const input = document.querySelector('#file')
const upload = document.querySelector('#upload')
const progress = document.querySelector('progress')
const status = document.querySelector('#status')
const error = document.querySelector('#error')
const channels = document.querySelector('#channels')
const files = document.querySelector('#files')
const empty = document.querySelector('#empty')
const dropZone = document.querySelector('#drop-zone')
const browse = document.querySelector('#browse')
const clear = document.querySelector('#clear')
const queue = document.querySelector('#queue')
const fileCount = document.querySelector('#file-count')

const chunkCount = file => Math.max(1, Math.ceil(file.size / chunkSize))
const sizeLabel = bytes => bytes >= chunkSize
  ? `${(bytes / chunkSize).toLocaleString(undefined, { maximumFractionDigits: 1 })} MiB`
  : `${bytes.toLocaleString()} bytes`
const chunksLabel = count => `${count} ${count === 1 ? 'chunk' : 'chunks'}`

function openStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('shardvault-storage-demo', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('files', { keyPath: 'id', autoIncrement: true })
      request.result.createObjectStore('chunks', { keyPath: ['fileId', 'index'] })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function read(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function storeFile(db, file, onProgress) {
  const entry = {
    name: file.name,
    type: file.type,
    size: file.size,
    count: chunkCount(file),
  }
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['files', 'chunks'], 'readwrite')
    const chunks = transaction.objectStore('chunks')
    transaction.oncomplete = () => resolve(entry)
    transaction.onabort = () => reject(transaction.error)
    const metadata = transaction.objectStore('files').add(entry)
    metadata.onsuccess = () => {
      entry.id = metadata.result
      function storeChunk(index) {
        const start = index * chunkSize
        const request = chunks.add({ fileId: entry.id, index, data: file.slice(start, start + chunkSize) })
        request.onsuccess = () => {
          const saved = index + 1
          onProgress(saved, entry.count)
          if (saved < entry.count) storeChunk(saved)
        }
      }
      storeChunk(0)
    }
  })
}

function showRouting(count) {
  channels.replaceChildren()
  for (let channel = 0; channel < 3; channel++) {
    const assigned = Math.floor((count + 2 - channel) / 3)
    const row = document.createElement('li')
    const name = document.createElement('span')
    name.textContent = `Channel ${channel + 1}`
    const total = document.createElement('small')
    total.textContent = chunksLabel(assigned)
    row.append(name, total)
    channels.append(row)
  }
}

async function downloadFile(db, entry) {
  const chunks = db.transaction('chunks').objectStore('chunks')
  const range = IDBKeyRange.bound([entry.id, 0], [entry.id, entry.count - 1])
  const records = await read(chunks.getAll(range))
  if (records.length !== entry.count) throw new Error('A file chunk is missing.')
  const blob = new Blob(records.map(record => record.data), { type: entry.type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = entry.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

function showError(failure) {
  error.textContent = failure?.name === 'QuotaExceededError'
    ? 'Browser storage is full. Try a smaller file.'
    : failure?.message || 'Browser storage is unavailable. Try again.'
}

async function showFiles(db) {
  const entries = await read(db.transaction('files').objectStore('files').getAll())
  files.replaceChildren()
  fileCount.textContent = `${entries.length} ${entries.length === 1 ? 'file' : 'files'}`
  empty.textContent = entries.length ? '' : 'No stored files yet.'
  for (const entry of entries.reverse()) {
    const row = document.createElement('li')
    const details = document.createElement('div')
    const name = document.createElement('span')
    name.textContent = entry.name
    const size = document.createElement('small')
    size.textContent = `${sizeLabel(entry.size)} · ${chunksLabel(entry.count)}`
    details.append(name, size)
    const download = document.createElement('button')
    download.textContent = 'Download'
    download.className = 'secondary'
    download.setAttribute('aria-label', `Download ${entry.name}`)
    download.addEventListener('click', async () => {
      error.textContent = ''
      download.disabled = true
      try {
        await downloadFile(db, entry)
      } catch (failure) {
        showError(failure)
      } finally {
        download.disabled = false
      }
    })
    row.append(details, download)
    files.append(row)
  }
}

async function start() {
  const db = await openStorage()
  await showFiles(db)
  let selected = []
  let saving = false

  function showQueue() {
    queue.replaceChildren()
    for (const [index, file] of selected.entries()) {
      const row = document.createElement('li')
      const details = document.createElement('div')
      const name = document.createElement('span')
      name.textContent = file.name
      const size = document.createElement('small')
      size.textContent = `${sizeLabel(file.size)} · ${chunksLabel(chunkCount(file))}`
      details.append(name, size)
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'secondary'
      remove.textContent = 'Remove'
      remove.setAttribute('aria-label', `Remove ${file.name} from selection`)
      remove.disabled = saving
      remove.addEventListener('click', () => {
        selected.splice(index, 1)
        showQueue()
        const next = queue.querySelectorAll('button')[index] || queue.lastElementChild?.querySelector('button') || browse
        next.focus()
      })
      row.append(details, remove)
      queue.append(row)
    }
    browse.disabled = saving
    clear.hidden = selected.length === 0
    clear.disabled = saving
    upload.disabled = saving || selected.length === 0
    upload.textContent = saving ? 'Storing…' : selected.length === 1 ? 'Store file' : 'Store files'
  }

  function addFiles(incoming) {
    if (saving || !incoming.length) return
    selected.push(...incoming)
    error.textContent = ''
    status.textContent = ''
    progress.hidden = true
    showQueue()
  }

  browse.addEventListener('click', () => input.click())
  input.addEventListener('change', () => {
    addFiles(input.files)
    input.value = ''
  })
  clear.addEventListener('click', () => {
    selected = []
    showQueue()
    browse.focus()
  })

  window.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    const overZone = !saving && dropZone.contains(event.target)
    event.dataTransfer.dropEffect = overZone ? 'copy' : 'none'
    dropZone.classList.toggle('dragging', overZone)
  })
  dropZone.addEventListener('dragleave', event => {
    if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('dragging')
  })
  window.addEventListener('drop', event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dropZone.classList.remove('dragging')
    if (dropZone.contains(event.target)) addFiles(event.dataTransfer.files)
  })

  showQueue()
  showRouting(0)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (saving || !selected.length) return
    saving = true
    showQueue()
    error.textContent = ''
    progress.max = selected.reduce((total, file) => total + chunkCount(file), 0)
    progress.value = 0
    progress.hidden = false
    status.textContent = 'Splitting files into chunks…'
    showRouting(0)
    let savedFiles = 0
    let savedChunks = 0
    try {
      while (selected.length) {
        const entry = await storeFile(db, selected[0], written => {
          const current = savedChunks + written
          progress.value = current
          status.textContent = `Writing chunks · ${current} of ${progress.max}`
          showRouting(current)
        })
        savedChunks += entry.count
        savedFiles++
        selected.shift()
      }
    } catch (failure) {
      showError(failure)
    } finally {
      progress.value = savedChunks
      showRouting(savedChunks)
      status.textContent = savedFiles
        ? `${savedFiles} ${savedFiles === 1 ? 'file' : 'files'} saved locally in ${chunksLabel(savedChunks)}.`
        : ''
      try {
        await showFiles(db)
      } catch (failure) {
        showError(failure)
      }
      saving = false
      showQueue()
    }
  })
}

start().catch(failure => {
  empty.textContent = 'Could not load stored files.'
  showError(failure)
})
