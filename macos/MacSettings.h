#import <WebKit/WebKit.h>

@interface MacSettings : NSObject <WKScriptMessageHandlerWithReply>
- (instancetype)initWithPage:(NSURL *)page command:(void (^)(NSString *))command;
+ (BOOL)menuOnly;
@end
