/** Markup for an `ag-dialog` in a test page, with the title the component needs to name the panel. */
export const agDialog = (id: string, body: string) =>
	`<ag-dialog id="${id}"><ui-dialog><ui-dialog-backdrop hidden></ui-dialog-backdrop><ui-dialog-content hidden><ui-dialog-title slot="title">${id}</ui-dialog-title>${body}</ui-dialog-content></ui-dialog></ag-dialog>`

/** The real component opens and closes a macrotask after it is asked to. */
export const settled = () => new Promise((resolve) => setTimeout(resolve))