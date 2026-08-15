import React from 'react';
import MeetingRoom from './components/MeetingRoom';
import './App.css';

function App() {
  return (
    <main className="app-main">
      <div className="classroom-bg-decor"></div>
      <div className="container">
        <header className="app-header">
          <h1 className="app-title">Virtual Classroom Portal</h1>
        </header>
        <MeetingRoom />
      </div>
    </main>
  );
}

export default App;

