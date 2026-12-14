// Sandboxed preload: exposes only the LAN co-op bridge to the game page.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('sagaburstCoop', {
  status: () => ipcRenderer.invoke('coop:status'),
  host: (port, room) => ipcRenderer.invoke('coop:host', port, room),
  join: (address, port) => ipcRenderer.invoke('coop:join', address, port),
  leave: () => ipcRenderer.invoke('coop:leave'),
  send: data => ipcRenderer.send('coop:send', data),
  onMessage: listener => {
    const handler = (_event, data) => listener(data)
    ipcRenderer.on('coop:message', handler)
    return () => ipcRenderer.removeListener('coop:message', handler)
  },
  scanRooms: (onRoom, onError) => {
    const room = (_event, beacon) => onRoom(beacon)
    const error = (_event, message) => onError?.(message)
    ipcRenderer.on('coop:room', room)
    ipcRenderer.on('coop:scan-error', error)
    ipcRenderer.send('coop:scan', true)
    return () => {
      ipcRenderer.removeListener('coop:room', room)
      ipcRenderer.removeListener('coop:scan-error', error)
      ipcRenderer.send('coop:scan', false)
    }
  },
  onState: listener => {
    const handler = (_event, state) => listener(state)
    ipcRenderer.on('coop:state', handler)
    return () => ipcRenderer.removeListener('coop:state', handler)
  },
})
