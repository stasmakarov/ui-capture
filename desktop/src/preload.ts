import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('uitrainerDesktop', {
  isDesktop: true,
  getConfig: () => ipcRenderer.invoke('desktop:getConfig'),
  pickDataDir: () => ipcRenderer.invoke('desktop:pickDataDir'),
  pickBrowserExe: () => ipcRenderer.invoke('desktop:pickBrowserExe'),
  openExtensionFolder: () => ipcRenderer.invoke('desktop:openExtensionFolder'),
  saveSettings: (payload: { dataDir: string; port: number; migrate: 'move' | 'switch' | null }) =>
    ipcRenderer.invoke('desktop:saveSettings', payload),
  checkUpdates: () => ipcRenderer.invoke('desktop:checkUpdates'),
  getAppVersion: () => ipcRenderer.invoke('desktop:getAppVersion'),
  copyText: (text: string) => ipcRenderer.invoke('desktop:copyText', text),
  onUpdateProgress: (callback: (info: { version: string; percent: number } | null) => void) => {
    const listener = (_event: unknown, info: { version: string; percent: number } | null) => callback(info)
    ipcRenderer.on('desktop:update-progress', listener)
    return () => ipcRenderer.removeListener('desktop:update-progress', listener)
  },
  onPlatformLinked: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('desktop:platform-linked', listener)
    return () => ipcRenderer.removeListener('desktop:platform-linked', listener)
  },
  getLastPlatformError: () => ipcRenderer.invoke('desktop:getLastPlatformError'),
  onPlatformError: (callback: (message: string | null) => void) => {
    const listener = (_event: unknown, message: string | null) => callback(message)
    ipcRenderer.on('desktop:platform-error', listener)
    return () => ipcRenderer.removeListener('desktop:platform-error', listener)
  },
})

contextBridge.exposeInMainWorld('portDialog', {
  submit: (port: number) => ipcRenderer.send('port-chosen', port),
  cancel: () => ipcRenderer.send('port-chosen', null),
})
