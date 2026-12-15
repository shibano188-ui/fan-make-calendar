import { Component, type ReactNode } from 'react';

// 画面のどこかで例外が出たときの受け皿（2026-12-17）。これが無いと、1か所の例外でアプリ全体が白い画面になり、
// 落として開き直すまで何もできなかった。出たら「開き直す」だけの画面にする（開き直せば最初の画面から始まる）
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error('[ErrorBoundary]', error);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-5 px-8 text-center"
        style={{ backgroundColor: 'var(--bg-primary, #fff)', color: 'var(--label-primary, #111)' }}>
        <p className="text-[18px] font-extrabold">表示できませんでした</p>
        <button onClick={() => { window.location.href = '/'; }}
          className="px-8 py-3 rounded-full text-[16px] font-bold"
          style={{ backgroundColor: 'var(--accent-color, #FBC000)', color: 'var(--accent-on, #111)' }}>
          開き直す
        </button>
      </div>
    );
  }
}
