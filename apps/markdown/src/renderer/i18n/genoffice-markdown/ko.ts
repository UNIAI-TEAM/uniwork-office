import type { zh } from './zh'

export const ko = {
  backlinks: '백링크',
  backlinksEmpty: '아직 링크한 노트가 없습니다.',
  backlinksRefresh: '백링크 새로고침',
  graph: '그래프 보기',
  graphClose: '그래프 닫기',
  graphEmpty: '볼트에 아직 노트가 없습니다.',
  graphTruncated: '노트가 너무 많아 그래프에 앞의 {shown} / {total}개만 표시됩니다.',
  suggestCreateNote: '새 노트 만들기',
  tags: '태그',
  tagsEmpty: '볼트에 아직 #태그가 없습니다',
  blockLink: '블록 링크 복사',
  blockLinkCopied: '{link} 복사됨',
  blockLinkNone: '여기에는 링크할 블록이 없습니다',
  insertFootnote: '각주',
  statusWords: '{n}단어',
  statusChars: '{n}자',
  highlight: '형광펜',
  diskChangedMsg: '이 파일이 다른 프로그램에서 변경되었습니다.',
  diskConflictMsg: '이 파일이 디스크에서 변경되었습니다. 저장하면 해당 변경 사항을 덮어씁니다.',
  diskReload: '다시 불러오기',
  diskKeepMine: '내 내용 유지',
  diskOverwrite: '그래도 덮어쓰기',
  aiEditsPaused:
    'Mind가 이 문서에서 작업 중입니다. 직접 편집이 일시 중지되었습니다. 계속하려면 Mind를 중지하세요.',
} satisfies Record<keyof typeof zh, string>
