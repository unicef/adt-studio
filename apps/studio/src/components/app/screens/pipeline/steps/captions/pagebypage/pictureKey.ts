/** A picture's key on the screen: its page and its own id. */
export const pictureKey = (pageId: string, imageId: string) => `${pageId}|${imageId}`
export const imageIdOf = (key: string) => key.slice(key.indexOf("|") + 1)
