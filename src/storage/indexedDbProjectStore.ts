import { openWorkspaceDatabase, WORKSPACE_DATABASE_NAME } from './workspaceDatabase'
import { isProjectDocument } from './projectSchema'
import type { ProjectDocument } from './projectSchema'

export class IndexedDbProjectStore {
  private databasePromise: Promise<IDBDatabase> | null = null

  constructor(
    private readonly databaseName = WORKSPACE_DATABASE_NAME,
    private readonly storeName = 'projects',
  ) {}

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise
    this.databasePromise = openWorkspaceDatabase(this.databaseName, [this.storeName])
    return this.databasePromise
  }

  async save(project: ProjectDocument): Promise<void> {
    if (!isProjectDocument(project)) {
      throw new TypeError('Project document failed schema validation.')
    }
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(this.storeName, 'readwrite')
      transaction.objectStore(this.storeName).put(project)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save the project.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('Project save transaction was aborted.'))
    })
  }

  async get(id: string): Promise<ProjectDocument | null> {
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(this.storeName, 'readonly').objectStore(this.storeName).get(id)
      request.onsuccess = () => {
        const value: unknown = request.result
        resolve(isProjectDocument(value) ? value : null)
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to read the project.'))
    })
  }

  async list(): Promise<ProjectDocument[]> {
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(this.storeName, 'readonly').objectStore(this.storeName).getAll()
      request.onsuccess = () => {
        const projects = (request.result as unknown[]).filter(isProjectDocument)
        projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        resolve(projects)
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list local projects.'))
    })
  }

  async delete(id: string): Promise<void> {
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(this.storeName, 'readwrite')
      transaction.objectStore(this.storeName).delete(id)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to delete the project.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('Project delete transaction was aborted.'))
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}
