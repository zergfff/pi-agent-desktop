import { Component } from 'react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('UI render failed', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="fatal-error">
          <strong>界面渲染失败</strong>
          <pre>{String(this.state.error?.message || this.state.error)}</pre>
          <button className="btn secondary" onClick={() => window.location.reload()}>重新加载</button>
        </div>
      );
    }
    return this.props.children;
  }
}
