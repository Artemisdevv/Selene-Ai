const DB_NAME = "selene-ai-attachments";
const STORE_NAME = "files";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open attachment storage"));
  });
}

export async function saveAttachment(id: string, file: Blob): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(file, id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to save attachment"));
  }).finally(() => db.close());
}

export async function loadAttachment(id: string): Promise<Blob | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(id);
    request.onsuccess = () => resolve(request.result as Blob | undefined);
    request.onerror = () => reject(request.error ?? new Error("Unable to read attachment"));
    transaction.oncomplete = () => db.close();
  });
}

export async function deleteAttachment(id: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to delete attachment"));
  }).finally(() => db.close());
}

export async function clearAttachments(): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to clear attachment storage"));
  }).finally(() => db.close());
}

export async function getAttachmentStorageStats(): Promise<{ count: number; bytes: number }> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).openCursor();
    let count = 0;
    let bytes = 0;
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const file = cursor.value as Blob;
      if (file instanceof Blob) { count++; bytes += file.size; }
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to inspect attachment storage"));
    transaction.oncomplete = () => { db.close(); resolve({ count, bytes }); };
    transaction.onerror = () => { db.close(); reject(transaction.error ?? new Error("Unable to inspect attachment storage")); };
  });
}

export async function pruneUnusedAttachments(referencedIds: ReadonlySet<string>): Promise<number> {
  const db = await openDatabase();
  try {
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).getAllKeys();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Unable to inspect attachment storage"));
    });
    const unused = keys.filter((key): key is string => typeof key === "string" && !referencedIds.has(key));
    if (!unused.length) return 0;
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      unused.forEach((key) => store.delete(key));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Unable to clean attachment storage"));
    });
    return unused.length;
  } finally { db.close(); }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Unable to read attachment"));
    reader.onerror = () => reject(reader.error ?? new Error("Unable to read attachment"));
    reader.readAsDataURL(blob);
  });
}
