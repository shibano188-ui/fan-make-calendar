import { useNavigate } from 'react-router-dom';
import SurveyFlow from '../components/survey/SurveyFlow';

// /survey で開くアンケート（お知らせのリンクなどから）。中身は開いたときに出るもの（SurveySheet）と同じで、こちらは閉じられる。

export default function Survey() {
  const navigate = useNavigate();
  const goBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };
  return (
    <div className="fixed inset-0 overflow-y-auto overscroll-contain" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app min-h-full">
        <SurveyFlow forced={false} onFinish={goBack} />
      </div>
    </div>
  );
}
