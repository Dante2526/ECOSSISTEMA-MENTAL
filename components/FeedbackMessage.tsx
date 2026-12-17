
import React from 'react';

interface FeedbackMessageProps {
    message: string;
}

export const FeedbackMessage: React.FC<FeedbackMessageProps> = React.memo(({ message }) => {
    if (!message) {
        return null;
    }

    return (
        <div className="fixed bottom-5 left-1/2 w-fit max-w-[80vw] -translate-x-1/2 bg-black/60 text-white/90 border border-white/20 px-4 py-2 rounded-full z-50 text-center transition-all duration-300 font-semibold tracking-wide text-xs backdrop-blur">
            {message}
        </div>
    );
});
