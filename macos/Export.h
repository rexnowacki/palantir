#import <WebKit/WebKit.h>

// Handles Chronicle JSON export via NSSavePanel from the bundled timer page.
@interface ChronicleExport : NSObject <WKScriptMessageHandlerWithReply>
- (instancetype)initWithPage:(NSURL *)page;
@end
