import { createContext, useContext } from "react"

/**
 * The start page adds its videos through the step (`useVideoUploads`), so that an upload outlives the start page: the
 * step's screen takes over with the upload's progress, Try again and Dismiss, and puts the video on its part.
 */
const FirstUpload = createContext<(sectionId: string | null) => void>(() => {})

export const FirstUploadProvider = FirstUpload.Provider
export const useFirstUpload = () => useContext(FirstUpload)
