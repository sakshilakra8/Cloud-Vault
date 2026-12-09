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
    count: Math.max(1, Math.ceil(file.size / chunkSize)),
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
    row.textContent = `Telegram channel ${channel + 1} · ${assigned} ${assigned === 1 ? 'chunk' : 'chunks'}`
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
  empty.textContent = entries.length ? '' : 'No stored files yet.'
  for (const entry of entries.reverse()) {
    const row = document.createElement('li')
    const details = document.createElement('div')
    const name = document.createElement('span')
    name.textContent = entry.name
    const size = document.createElement('small')
    size.textContent = `${entry.size.toLocaleString()} bytes · ${entry.count} ${entry.count === 1 ? 'chunk' : 'chunks'}`
    details.append(name, size)
    const download = document.createElement('button')
    download.textContent = 'Download'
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
  upload.disabled = false
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const file = input.files[0]
    if (!file || upload.disabled) return
    upload.disabled = true
    input.disabled = true
    error.textContent = ''
    progress.hidden = false
    progress.value = 0
    status.textContent = 'Splitting file into chunks…'
    showRouting(0)
    try {
      const entry = await storeFile(db, file, (saved, total) => {
        progress.max = total
        progress.value = saved
        status.textContent = `Writing chunks · ${saved} of ${total}`
        showRouting(saved)
      })
      status.textContent = `${entry.name} saved locally in ${entry.count} ${entry.count === 1 ? 'chunk' : 'chunks'}.`
      form.reset()
      await showFiles(db)
    } catch (failure) {
      status.textContent = ''
      progress.hidden = true
      showRouting(0)
      showError(failure)
    } finally {
      input.disabled = false
      upload.disabled = false
    }
  })
}

start().catch(failure => {
  empty.textContent = 'Could not load stored files.'
  showError(failure)
})
