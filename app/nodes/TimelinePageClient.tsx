'use client';

import React from 'react';
import dynamic from 'next/dynamic';

const TimelineWorkspace = dynamic(
  () => import('@/app/_components/timeline/TimelineWorkspace'),
  {
    ssr: false,
    loading: () => null,
  }
);

export default function TimelinePageClient() {
  return <TimelineWorkspace />;
}
