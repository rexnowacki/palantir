#import <WebKit/WebKit.h>

// Handles playback requests from the bundled timer page.
@interface Spotify : NSObject <WKScriptMessageHandlerWithReply>
- (instancetype)initWithPage:(NSURL *)page;
@end
