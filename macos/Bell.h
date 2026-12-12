#import <WebKit/WebKit.h>

// Plays the sampled bronze bell natively and posts macOS notifications.
@interface NativeBell : NSObject <WKScriptMessageHandlerWithReply>
- (instancetype)initWithPage:(NSURL *)page;
- (NSDictionary *)ring:(NSDictionary *)payload;
@end
