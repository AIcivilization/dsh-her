/** What 真人桌宠's settings window can ask the main process (main/standalone.ts). */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { PetChange, PetView } from './standalone.ts'

export interface PetBridge {
  state(): Promise<PetView>
  /** The task desk: the jobs she handed over, how each is going, steps, what changed. */
  desk(): Promise<import('../../src/standalone/hands.ts').DeskJob[]>
  stopRun(run: number): Promise<PetView>
  openInHand(key: string): Promise<PetView>
  showFile(key: string, path: string): Promise<PetView>
  answerCard(id: number, choice: number): Promise<PetView>
  /** A folder for her hands to work in, from the system's dialog. */
  addPlace(): Promise<PetView>
  /** Choose a 设计包 with the system's file dialog and look at it. */
  pick(): Promise<PetView>
  /** Look at a 设计包 dropped on the window. */
  drop(file: File): Promise<PetView>
  install(): Promise<PetView>
  dismiss(): Promise<PetView>
  use(cid: string): Promise<PetView>
  remove(cid: string): Promise<PetView>
  set(change: PetChange): Promise<PetView>
  /** Look for a new version now. */
  checkUpdate(): Promise<PetView>
  /** Download the version offered and start again with it. */
  getUpdate(): Promise<PetView>
  /** Go back to the version before. */
  goBack(): Promise<PetView>
  /** Keep her API key (empty: forget it). */
  setKey(key: string): Promise<PetView>
  /** Read the models the chosen brain offers (goes on after this answers). */
  loadBrainModels(): Promise<PetView>
  /** One sentence from the chosen brain (goes on after this answers). */
  tryBrain(): Promise<PetView>
  /** Open where to get a service's key, in the browser. */
  openKeyPage(id: string): Promise<void>
  /** Have her say something of her own now. */
  tryFirst(): Promise<PetView>
  /** One sentence out loud in this voice; `audio` (MP3) when the window should play it itself (she is not on the desktop to say it). */
  tryVoice(id: string): Promise<{ view: PetView; audio?: Uint8Array }>
  /** Download what listening needs (it goes on after this answers), or take it away again. */
  installListen(): Promise<PetView>
  removeListen(): Promise<PetView>
  /** Ready-made pets: read the list (at most once a day), a picture (`data:` URL), download one (goes on after this answers). */
  loadPets(): Promise<PetView>
  petPicture(id: string): Promise<string | undefined>
  getPet(id: string): Promise<PetView>
  /** Open her talk bar. */
  talk(): void
  quit(): void
  /** Something changed outside the window (the tray, a file double-clicked). */
  onChanged(listener: () => void): void
}

const bridge: PetBridge = {
  state: () => ipcRenderer.invoke('pet:state'),
  pick: () => ipcRenderer.invoke('pet:pick'),
  addPlace: () => ipcRenderer.invoke('pet:place-add'),
  desk: () => ipcRenderer.invoke('pet:desk'),
  stopRun: run => ipcRenderer.invoke('pet:run-stop', run),
  openInHand: key => ipcRenderer.invoke('pet:open-in-hand', key),
  showFile: (key, path) => ipcRenderer.invoke('pet:show-file', key, path),
  answerCard: (id, choice) => ipcRenderer.invoke('pet:card-answer', id, choice),
  drop: file => ipcRenderer.invoke('pet:open', webUtils.getPathForFile(file)),
  install: () => ipcRenderer.invoke('pet:install'),
  dismiss: () => ipcRenderer.invoke('pet:dismiss'),
  use: cid => ipcRenderer.invoke('pet:use', cid),
  remove: cid => ipcRenderer.invoke('pet:remove', cid),
  set: change => ipcRenderer.invoke('pet:set', change),
  checkUpdate: () => ipcRenderer.invoke('pet:update-check'),
  getUpdate: () => ipcRenderer.invoke('pet:update-get'),
  goBack: () => ipcRenderer.invoke('pet:update-back'),
  setKey: key => ipcRenderer.invoke('pet:key', key),
  loadBrainModels: () => ipcRenderer.invoke('pet:brain-models'),
  tryBrain: () => ipcRenderer.invoke('pet:brain-try'),
  openKeyPage: id => ipcRenderer.invoke('pet:open-key-page', id),
  tryFirst: () => ipcRenderer.invoke('pet:first-try'),
  tryVoice: id => ipcRenderer.invoke('pet:voice-try', id),
  installListen: () => ipcRenderer.invoke('pet:listen-install'),
  removeListen: () => ipcRenderer.invoke('pet:listen-remove'),
  loadPets: () => ipcRenderer.invoke('pet:pets'),
  petPicture: id => ipcRenderer.invoke('pet:pet-picture', id),
  getPet: id => ipcRenderer.invoke('pet:pet-get', id),
  talk: () => ipcRenderer.send('pet:talk'),
  quit: () => ipcRenderer.send('pet:quit'),
  onChanged: listener => { ipcRenderer.on('pet:changed', () => listener()) },
}

contextBridge.exposeInMainWorld('pet', bridge)
