export function captionAnswers(properties?: Record<string, string>) {
    if (!properties) return [];
    return Object.entries(properties).flatMap(([key, question]) => {
        if (!key.startsWith("captionQuestion.") || !key.endsWith(".question")) return [];
        const prefix = key.slice(0, -".question".length);
        const source = properties[`${prefix}.source`];
        return [{key, question, answer: properties[`${prefix}.answer`]?.trim(), caption: properties[`${prefix}.caption`],
            contextual: source === "videoContext", videoEvidence: source === "video" || source === "videoContext"}];
    });
}

/** Keep ordinary and mixed-modality result sets intact. For question results, surface answered shots first. */
export function selectQuestionResults<T extends {properties?: Record<string, string>}>(items: T[], includeSceneMatches: boolean) {
    const answers = items.map(item => captionAnswers(item.properties));
    const questionResults = items.length > 0 && answers.every(list => list.length > 0);
    const answered = items.filter((_, index) => answers[index].some(entry => entry.answer));
    return {questionResults, answerCount: answered.length,
        visible: questionResults && answered.length && !includeSceneMatches ? answered : items};
}
