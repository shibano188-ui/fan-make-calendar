/** 変換中の改行か。iPhone は変換を決める改行で isComposing が false になるので、keyCode でも見る */
export const isComposing = (e: React.KeyboardEvent): boolean => e.nativeEvent.isComposing || e.keyCode === 229;
