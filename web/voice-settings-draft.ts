export async function saveDraft(save: () => Promise<boolean>, clear: () => void): Promise<void> {
  if (await save()) clear();
}
